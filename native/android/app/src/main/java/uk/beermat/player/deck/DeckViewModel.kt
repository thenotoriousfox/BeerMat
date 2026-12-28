package uk.beermat.player.deck

import android.app.Application
import android.os.Build
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject
import uk.beermat.player.net.QuizError
import uk.beermat.player.net.QuizServer
import uk.beermat.player.net.RelayServer
import uk.beermat.player.online.OnlineClient
import uk.beermat.player.online.OnlineError
import uk.beermat.player.tv.TvFinder
import uk.beermat.player.ui.t

enum class DeckStage { Find, Code, Run }

data class DeckUi(
    val stage: DeckStage = DeckStage.Find,
    val searching: Boolean = false,
    /** The account's laptops running a quiz, to choose from (BeerMat Online's /v1/me/desks). */
    val laptops: List<JSONObject> = emptyList(),
    val address: String = "",
    val title: String = "",
    val deck: DeckState? = null,
    val busy: Boolean = false,
    val message: String = "",
    val error: Boolean = false,
)

/**
 * Run the night: this phone hosting the quiz on the laptop, beside the Qt desk (the deck routes in server.js). Signed in
 * to BeerMat Online, it finds the laptop through the account, not the network (venue Wi-Fi often keeps devices apart):
 * the account's laptops running a quiz, each with its addresses and its quizmaster link (a Cloudflare tunnel), and a
 * ticket for it. It tries the laptop's address on this network first, then the link. Without the account it finds the
 * laptop on BeerMat's own quiz Wi-Fi and signs in with the code the desk shows. Then it does what the desk's Next,
 * Close, Reveal and the round's own controls do. Clips, songs and audio play from the laptop: the phone asks the desk.
 */
class DeckViewModel(app: Application) : AndroidViewModel(app) {
    private val prefs = app.getSharedPreferences("beermat-deck", 0)
    private val online = OnlineClient(app)
    private val _ui = MutableStateFlow(DeckUi(address = prefs.getString("address", "") ?: ""))
    val ui: StateFlow<DeckUi> = _ui
    private var server: QuizServer? = null
    private var relay: RelayServer? = null
    private var key: String? = prefs.getString("key", null)
    private var following: Job? = null
    private val name get() = online.profile?.optString("displayName")?.takeIf { it.isNotBlank() }?.let { t("{name}’s phone", "name" to it) } ?: Build.MODEL

    fun say(text: String, error: Boolean = false) = _ui.update { it.copy(message = text, error = error) }

    /** Where the laptop is: through the account when signed in; otherwise on the quiz Wi-Fi (the last address, the
     *  network's router, BeerMat's hotspot). */
    fun search() {
        if (_ui.value.searching) return
        _ui.update { it.copy(searching = true, message = "", error = false, laptops = emptyList()) }
        viewModelScope.launch {
            try {
                if (online.signedIn) {
                    val laptops = try { online.desks().filter { it.optString("role") != "remote" } } catch (e: OnlineError) { say(e.message ?: "", true); null }
                    if (laptops != null) {
                        if (laptops.isEmpty()) say(t("No quiz laptop is open on your account. Open BeerMat on the laptop, signed in to BeerMat Online."), true)
                        else if (laptops.size == 1) open(laptops[0])
                        else _ui.update { it.copy(laptops = laptops) }
                        return@launch
                    }
                }
                val context = getApplication<Application>()
                val gateway = TvFinder.gateway(context)
                val places = (TvFinder.candidates(prefs.getString("address", null), gateway) + listOfNotNull(gateway, TvFinder.HOTSPOT).map { QuizServer.normalise("$it:${TvFinder.DESK_PORT}") }).distinct()
                val found = TvFinder.find(places) { base -> runCatching { QuizServer(base).deckHello().optString("title", "BeerMat") }.getOrNull() }
                if (found == null) say(t("No quiz found. Sign in to BeerMat Online (Profile) with the laptop’s account, or join the quiz Wi-Fi, or type the laptop’s address."), true)
                else connect(found.first)
            } finally { _ui.update { it.copy(searching = false) } }
        }
    }

    /** One of the account’s laptops: its address on this network if it answers, else relayed through BeerMat Online,
     *  else its quizmaster link last (a tunnel can fail where the relay works). Signed in with a ticket (direct) or the
     *  relay token (relayed). */
    fun open(laptop: JSONObject) = work {
        _ui.update { it.copy(laptops = emptyList()) }
        val addresses = laptop.optJSONArray("addresses")?.let { a -> (0 until a.length()).map { a.getString(it) } }.orEmpty()
        val venueKey = laptop.getString("venueKey")
        val lan = TvFinder.find(addresses) { b -> runCatching { QuizServer(b).deckHello().optString("title", "BeerMat") }.getOrNull() }?.first
        if (lan != null) return@work direct(laptop, lan)
        val r = try { online.relayConnect(venueKey) } catch (e: Exception) {
            val link = laptop.optString("link").takeIf { it.startsWith("https://") } ?: throw e
            return@work direct(laptop, link)
        }
        val rs = RelayServer(online.baseUrl, r.getString("keyId"), r.getString("token"))
        relay = rs; server = null
        _ui.update { it.copy(address = online.baseUrl, title = laptop.optString("title", "BeerMat")) }
        // No deckLogin needed — the relay token is the auth.
        key = rs.token
        run()
    }

    private suspend fun direct(laptop: JSONObject, base: String) {
        val s = QuizServer(base)
        server = s; relay = null
        _ui.update { it.copy(address = s.base, title = laptop.optString("title", "BeerMat")) }
        signedIn(s.deckLogin(name, ticket = online.deckTicket(laptop.getString("venueKey"))))
    }

    /** The laptop at [address]: a ticket from BeerMat Online if this account may host there, else the desk's code. */
    fun connect(address: String) = work {
        val s = try { QuizServer(address) } catch (_: Exception) { throw QuizError(t("That address isn’t a BeerMat quiz."), 0) }
        val hello = s.deckHello()
        server = s; relay = null
        prefs.edit().putString("address", s.base).apply()
        _ui.update { it.copy(address = s.base, title = hello.optString("title", "BeerMat")) }
        // Back to a laptop this phone already hosts: the key it had still works until the desk takes it off.
        if (key != null && prefs.getString("keyFor", null) == s.base && runCatching { s.host(key!!, "state") }.isSuccess) return@work run()
        val ticket = if (online.signedIn) try { online.deckTicket(hello.getString("venueKey")) } catch (e: OnlineError) { say(e.message ?: "", true); null } else null
        if (ticket == null) { _ui.update { it.copy(stage = DeckStage.Code) }; return@work }
        signedIn(s.deckLogin(name, ticket = ticket))
    }

    fun code(code: String) = work { signedIn(server!!.deckLogin(name, code = code)) }

    private fun signedIn(newKey: String) {
        key = newKey
        prefs.edit().putString("key", newKey).putString("keyFor", server!!.base).apply()
        run()
    }

    private fun run() {
        _ui.update { it.copy(stage = DeckStage.Run) }
        following?.cancel()
        val k = key ?: return
        val rs = relay
        if (rs != null) {
            following = viewModelScope.launch { rs.updates(k).collect { if (it) refresh() } }
        } else {
            val s = server ?: return
            following = viewModelScope.launch { s.updates(k).collect { if (it) refresh() } }
        }
    }

    private suspend fun refresh() {
        val k = key ?: return
        try {
            val rs = relay
            val state = if (rs != null) rs.state() else { val s = server ?: return; s.host(k, "state") }
            val d = DeckState.parse(state)
            _ui.update { it.copy(deck = d) }
            // The answer appears when the TV's drum roll ends, which nothing announces: look again until it has.
            if (d.question?.revealing == true) viewModelScope.launch { kotlinx.coroutines.delay(1000); refresh() }
        }
        catch (e: QuizError) { if (e.status == 401 || e.status == 403) signedOut(t("The desk has taken this phone off. Sign in again to host.")) }
        catch (_: Exception) {}
    }

    private fun signedOut(why: String) {
        following?.cancel(); key = null; relay = null
        prefs.edit().remove("key").remove("keyFor").apply()
        _ui.update { it.copy(stage = DeckStage.Find, deck = null) }
        say(why, true)
    }

    fun leave() = work {
        runCatching { hostCommand("logout") }
        signedOut(t("This phone no longer hosts the quiz"))
        say(t("This phone no longer hosts the quiz"))
    }

    private fun work(block: suspend () -> Unit) {
        if (_ui.value.busy) return
        _ui.update { it.copy(busy = true, message = "", error = false) }
        viewModelScope.launch {
            try { block() } catch (e: Exception) { say(e.message ?: t("Something went wrong"), true) }
            finally { _ui.update { it.copy(busy = false) } }
        }
    }

    /** Sends a host command through the direct server or the relay, whichever is active. */
    private suspend fun hostCommand(route: String, body: JSONObject = JSONObject()): JSONObject {
        val k = key!!
        val rs = relay
        return if (rs != null) rs.host(k, route, body) else server!!.host(k, route, body)
    }

    /** One of the desk's routes; [done] is said when it works. */
    private fun act(route: String, body: JSONObject = JSONObject(), done: String) = work {
        hostCommand(route, body)
        say(done)
        refresh()
    }

    private val deck get() = _ui.value.deck
    private val current get() = deck?.question?.id?.let { it as Any } ?: JSONObject.NULL

    // ---- as the Qt desk's Next, Back, Send, Close, Reveal, Pause (desk.py) ----
    fun next() {
        when (val step = deck?.takeIf { it.canNext }?.nextStep ?: return) {
            "finish" -> work {
                val ended = JSONObject().put("ended", true).put("leaderboardVisible", true)
                hostCommand("settings", ended)
                if (deck?.question != null) hostCommand("board", JSONObject().put("action", "show"))
                say(t("Quiz finished: the final standings are on the TV")); refresh()
            }
            "show" -> act("board", JSONObject().put("action", "show"), t("Leaderboard on the TV"))
            "suddenDeath" -> suddenDeath("start")
            "suddenDeathSkip" -> suddenDeath("skip")
            "recap" -> act("recap", JSONObject().put("action", "start"), t("The secret round’s first answer is on the TV"))
            "recapAnswer", "recapResults" -> act("recap", JSONObject().put("action", "next"), if (step == "recapResults") t("The round’s results are on the TV") else t("Next secret answer revealed"))
            "reveal", "revealFirst", "revealSecond" -> act("board", JSONObject().put("action", "next"), when (step) { "revealFirst" -> t("The leader revealed"); "revealSecond" -> t("Second place revealed: the full board"); else -> t("Next position revealed") })
            else -> act("next", JSONObject().put("expectedQuestion", current), t("Next question opened"))
        }
    }

    fun back() {
        val label = deck?.back ?: return
        work {
            val step = hostCommand("state").optJSONObject("back") ?: return@work
            hostCommand("back", JSONObject().put("kind", step.getString("kind")).apply { if (step.optInt("answers") > 0) put("discard", true) })
            say(t("Back: {step}", "step" to label)); refresh()
        }
    }

    /** Sudden Death's controls. The question the phone shows goes with each, so a second tap can't act on the next one. */
    fun suddenDeath(action: String) = act("sudden-death", JSONObject().put("action", action).put("expectedQuestion", current),
        when { action == "skip" -> t("Sudden Death skipped"); action == "replace" && deck?.suddenDeath?.status == "ready" -> t("Another tie-breaker is ready"); else -> t("Tie-breaker opened") })

    fun send() { if (deck?.canSend == true) act("send", done = t("Question sent to the phones")) }
    /** VAR Check ruling: overturned gives the question's points; either way the TV shows the decision. */
    /** Overrule the automatic marking: this team's points for the question in play. */
    // ---- Teams and Tools (as the desk's Teams & marking and its Tools button) ----
    fun setView(view: String) = act("settings", JSONObject().put("displayMode", view), t("The TV changed"))
    fun setVarCheck(limit: String) = act("settings", JSONObject().put("varCheck", limit), t("Saved"))
    fun setSwitch(key: String, on: Boolean) = act("settings", JSONObject().put(key, on), t("Saved"))
    fun spinList(text: String) {
        val items = text.lines().map { it.trim() }.filter { it.isNotEmpty() }
        if (items.size < 2) return say(t("Put at least two entries on the wheel, one per line"), true)
        act("wheel", JSONObject().put("items", org.json.JSONArray(items)), t("The wheel is spinning on the TV"))
    }
    fun spinTeams() = act("wheel", JSONObject().put("kind", "weighted"), t("The wheel is spinning on the TV"))
    fun spinSaved(id: String) = act("wheel", JSONObject().put("saved", id), t("The wheel is spinning on the TV"))
    fun startTimer(minutes: String, seconds: String, label: String) {
        val total = (minutes.trim().ifEmpty { "0" }.toIntOrNull() ?: -1) * 60 + (seconds.trim().ifEmpty { "0" }.toIntOrNull() ?: -1)
        if (total < 1) return say(t("Set the minutes and seconds first"), true)
        act("timer", JSONObject().put("action", "start").put("seconds", total).put("label", label.trim()), t("Countdown on the TV"))
    }
    fun pauseTimer(paused: Boolean) = act("timer", JSONObject().put("action", if (paused) "resume" else "pause"), if (paused) t("Countdown carries on") else t("Countdown paused"))
    fun stopTimer() = act("timer", JSONObject().put("action", "stop"), t("Countdown removed"))
    fun fastTrack(team: String?, first: Boolean) {
        if (team.isNullOrEmpty()) return say(t("Choose a team first"), true)
        act("fasttrack", JSONObject().put("team", team).put("action", if (first) "first" else "wheel"), if (first) t("Fast Track: into first place") else t("The Fast Track wheel is spinning on the TV"))
    }
    fun askOnTheFly(type: String, options: Int, seconds: Int, points: Int) =
        act("fly", JSONObject().put("type", type).put("seconds", seconds).put("points", points).also { if (type == "choice") it.put("options", options) }, t("Question on the fly: answers open"))
    fun setFlyAnswer(answer: String) = act("fly/answer", JSONObject().put("question", current).put("answer", answer.trim()), t("Answer set: teams marked"))
    fun bingoVerdict(call: DeckBingoCall, correct: Boolean) =
        act("bingo-verdict", JSONObject().put("shout", call.id).put("correct", correct), if (correct) t("{team}: bingo!", "team" to call.name) else t("{team}: not a bingo", "team" to call.name))
    fun admitAll() = act("admit", JSONObject(), t("Everyone waiting is in"))
    fun admit(team: DeckTeamRef) = act("team", JSONObject().put("id", team.id).put("action", "admit"), t("{team} is in", "team" to team.name))
    fun photo(team: DeckTeamRef, approve: Boolean) =
        act("team", JSONObject().put("id", team.id).put("action", if (approve) "approvePhoto" else "rejectPhoto"), if (approve) t("Photo approved: it’s on the TV") else t("Photo removed"))
    fun adjust(team: DeckTeamRef?, points: String, reason: String): Boolean {
        val n = points.trim().toIntOrNull()
        if (team == null || n == null || n == 0 || reason.isBlank()) { say(t("Choose a team, the points and a reason"), true); return false }
        act("adjust", JSONObject().put("team", team.id).put("points", n).put("reason", reason.trim()), t("{team}: {points} points ({reason})", "team" to team.name, "points" to (if (n > 0) "+$n" else "$n"), "reason" to reason.trim()))
        return true
    }

    /** A random number from the first number to the last on the TV's wheel (as the desk's Tools; 2–60 numbers). */
    fun spinNumber(from: String, to: String) {
        val min = from.trim().toIntOrNull(); val max = to.trim().toIntOrNull()
        if (min == null || max == null || max <= min) return say(t("Type a whole number in each box, the second bigger than the first"), true)
        if (max - min >= 60) return say(t("The wheel holds up to 60 numbers"), true)
        act("wheel", JSONObject().put("kind", "number").put("min", min).put("max", max), t("The wheel is spinning on the TV: {min} to {max}", "min" to min, "max" to max))
    }

    fun spotlight(team: DeckAnswer) = act("spotlight", JSONObject().put("team", team.team).put("question", current), t("{team}’s answer is on the TV", "team" to team.name))
    fun mark(team: DeckAnswer, points: Int) = act("mark", JSONObject().put("team", team.team).put("question", current).put("points", points), t("{team}: {points} points", "team" to team.name, "points" to points))
    fun ruleVar(check: Long, decision: String) = act("var", JSONObject().put("id", check).put("decision", decision), if (decision == "overturned") t("VAR Check: overturned") else t("VAR Check: the decision stands"))
    fun close() { if (deck?.canClose == true) act("close", JSONObject().put("expectedQuestion", current), t("Answers closed")) }
    fun pause() { if (deck?.canPause == true) act("pause", JSONObject().put("expectedQuestion", current), t("Timer paused")) }
    fun resume() { if (deck?.canResume == true) act("resume", JSONObject().put("expectedQuestion", current), t("Timer resumed")) }

    /** The TV plays the drum roll and the answer appears as it ends (up to 10 s), as on the desk. */
    fun reveal() {
        val d = deck?.takeIf { it.canReveal } ?: return
        work {
            val delay = if (d.fastRehearsal || d.revealSound == null) 0 else server?.let { minOf(10000, it.soundLength(d.revealSound)) } ?: 0
            hostCommand("reveal", JSONObject().put("question", d.question!!.id).put("revealed", true).put("delay", delay))
            say(if (delay > 0) t("Drum roll… the answer appears in {n}s", "n" to (delay + 999) / 1000) else t("Answer revealed on the TV")); refresh()
        }
    }

    fun buzz(action: String) {
        val q = deck?.question ?: return
        act("buzz", JSONObject().put("question", q.id).put("action", action).put("announced", ""), when (action) { "correct" -> t("Marked correct"); "wrong" -> t("Marked wrong"); else -> t("Passed to the next buzzer") })
    }

    /** Clips, songs, bingo calls and audio play from the laptop: the desk does them. */
    fun desk(action: String, value: Int? = null) = work {
        hostCommand("deck-command", JSONObject().put("action", action).apply { if (value != null) put("value", value) })
        say(t("Asked the desk"))
    }

    init { if (_ui.value.address.isNotBlank() && key != null) connect(_ui.value.address) }

    override fun onCleared() { following?.cancel() }
}
