package uk.beermat.player.deck

import org.json.JSONObject

/** The question in play, as the phone deck needs it (the host view of server.js's publicQuestion). */
data class DeckQuestion(
    val id: Long, val text: String, val type: String, val round: String,
    val open: Boolean, val live: Boolean, val held: Boolean, val paused: Boolean, val revealed: Boolean, val revealing: Boolean,
    val remaining: Long, val answer: String, val clips: Int, val audio: Boolean, val buzzing: String?,
    /** Wording only the desk shows until the reveal (hideText): the quizmaster reads it out. */
    val hideText: Boolean = false,
    /** A question asked on the fly (the Tools), and how many options it has: its answer is set once answers close. */
    val onTheFly: Boolean = false, val options: Int = 0,
    /** A Sudden Death tie-breaker: only the teams level for first answer it, for one point. */
    val suddenDeath: Boolean = false,
    /** Teams' BINGO calls waiting to be checked. */
    val bingoCalls: List<DeckBingoCall> = emptyList(),
)

/** A team's BINGO call waiting for the quizmaster: its stage (line, two lines, full house). */
data class DeckBingoCall(val id: Long, val name: String, val stage: String)

/** A team as the Teams and Tools need it: to choose, let in, or approve its photo. */
data class DeckTeamRef(val id: String, val name: String)

/** A countdown on the TV: running to `endsAt` (the laptop's clock), or paused with `remaining` left. */
data class DeckTimer(val seconds: Int, val label: String, val endsAt: Long, val remaining: Long?)

/** A saved wheel (a list, random numbers or a rollover jackpot). */
data class DeckWheel(val id: String, val name: String)

/** The desk's Tools as the phone shows them: what the TV shows, the room's switches, the VAR Check limit, the
 *  countdown and the saved wheels. */
data class DeckTools(
    val view: String = "auto", val varCheck: String = "round", val switches: Map<String, Boolean> = emptyMap(),
    val timer: DeckTimer? = null, val wheels: List<DeckWheel> = emptyList(), val serverTime: Long = 0,
)

/** A round about to start and how it works, as the quizmaster wrote it. */
data class DeckRound(val title: String, val intro: String)

data class DeckTeam(val name: String, val score: Double, val rank: Int, val connected: Boolean)

/** What a team answered to the question in play, its points, and whether its mark can be changed yet: as soon as the
 *  team locks its answer in (server.js deckAnswers). */
data class DeckAnswer(val team: String, val name: String, val answer: String, val points: Int, val canMark: Boolean,
                      /** Whether the team has answered yet (every team is listed), and a mark given without an answer. */
                      val answered: Boolean = true, val byHand: Boolean = false)

/** Every team's answer to the question in play: `full` is the question's points (Right), and every mark can be
 *  changed once answers close (`canMark`). */
data class DeckMarking(val question: Long, val full: Int, val canMark: Boolean, val rows: List<DeckAnswer>)

/** A team's VAR Check waiting for a ruling: its answer and the question's full points (what Overturn gives). */
data class DeckVar(val id: Long, val team: String, val answer: String, val full: Int)

/** A team's answer to a Sudden Death tie-breaker, closest first, how far out it was, and the bonus point. */
data class DeckSuddenAnswer(val name: String, val value: String, val distance: String, val points: Int)

/**
 * Round-End Sudden Death as the quizmaster sees it (server.js deskSuddenDeath): who's level for first place, the
 * tie-breaker and its answers, and what can be done. The server decides all of it.
 */
data class DeckSuddenDeath(
    val enabled: Boolean, val status: String?, val blocking: Boolean, val round: String,
    /** The teams playing it (before it starts, the ones level for first), and which of them have answered. */
    val teams: List<Pair<String, Boolean>>, val stillTied: List<String>,
    val question: String?, val answer: String, val next: String?, val answers: List<DeckSuddenAnswer>, val winner: String?,
    val unmarked: Int, val unused: Int, val count: Int, val recommended: Int, val short: Boolean, val exhausted: Boolean,
    val canStart: Boolean, val canReplace: Boolean, val canRetry: Boolean, val canSkip: Boolean,
) {
    val live get() = status != null && status != "skipped" && status != "over"

    companion object {
        fun parse(o: JSONObject): DeckSuddenDeath {
            val list = { key: String -> o.optJSONArray(key)?.let { a -> List(a.length()) { a.getJSONObject(it) } }.orEmpty() }
            val text = { x: JSONObject, key: String -> if (x.isNull(key)) "" else x.optString(key) }
            val withUnit = { x: JSONObject -> listOf(text(x, "answer"), text(x, "unit")).filter { it.isNotEmpty() }.joinToString(" ") }
            val status = text(o, "status").ifEmpty { null }
            val pool = o.optJSONObject("pool") ?: JSONObject(); val can = o.optJSONObject("can") ?: JSONObject()
            val question = o.optJSONObject("question")?.takeIf { !it.optBoolean("voided") }
            return DeckSuddenDeath(o.optBoolean("enabled"), status, o.optBoolean("blocking"), text(o, "round"),
                list(if (status == "ready") "teams" else "eligible").map { it.optString("name") to it.optBoolean("answered") }, list("teams").map { it.optString("name") },
                question?.optString("text"), question?.let(withUnit).orEmpty(), o.optJSONObject("next")?.let { "${it.optString("text")} (${withUnit(it)})" },
                list("answers").map { DeckSuddenAnswer(it.optString("name"), it.optString("value"), it.opt("distance")?.toString().orEmpty(), it.optInt("points")) },
                o.optJSONObject("winner")?.optString("name"), o.optInt("unmarked"), pool.optInt("unused"), pool.optInt("count"), pool.optInt("recommended"),
                pool.optBoolean("short"), o.optBoolean("exhausted"), can.optBoolean("start"), can.optBoolean("replace"), can.optBoolean("retry"), can.optBoolean("skip"))
        }
    }
}

/** The current recap question being shown on the TV after a secret round. */
data class DeckRecap(val round: String, val n: Int, val count: Int, val text: String, val answer: String)

/**
 * The quiz as the phone deck shows it, from /api/host/state: what the big button does next (the server's nextStep, as
 * the Qt desk's Next), the question and what can be done with it (the desk's canSend, canClose… in desk.py), and the
 * teams. Pure, so it can be tested without a phone.
 */
data class DeckState(
    val title: String, val nextStep: String?, val question: DeckQuestion?, val teams: List<DeckTeam>, val answered: Int,
    val back: String?, val backAnswers: Int, val deskOpen: Boolean, val revealSound: String?, val fastRehearsal: Boolean, val rehearsal: Boolean,
    val varChecks: List<DeckVar> = emptyList(),
    /** The next round's intro, for the quizmaster to read out before starting it (server.js nextRound). */
    val nextRound: DeckRound? = null,
    /** What each team answered, to overrule the automatic marking. */
    val marking: DeckMarking? = null,
    /** The current question being shown on the TV during a secret round recap (server.js recapState). */
    val recap: DeckRecap? = null,
    /** Teams in the room, teams in the waiting room, and photos waiting for approval. */
    val inRoom: List<DeckTeamRef> = emptyList(), val waiting: List<DeckTeamRef> = emptyList(), val photos: List<DeckTeamRef> = emptyList(),
    val tools: DeckTools = DeckTools(),
    val suddenDeath: DeckSuddenDeath? = null,
) {
    /** A question on the fly, closed with no answer yet: its answer marks the teams. */
    val flyNeedsAnswer get() = question.let { it != null && it.onTheFly && !it.open && !it.live && it.answer.isBlank() }
    val canNext get() = nextStep != null && question?.live != true
    val canSend get() = question.let { it != null && it.held && it.live }
    val canClose get() = question.let { it != null && (it.open || it.live) && !it.revealed }
    val canReveal get() = question.let { it != null && !it.open && !it.live && !it.revealed && !it.revealing }
    val canPause get() = question.let { it != null && it.open && !it.paused }
    val canResume get() = question.let { it != null && it.paused && !it.held }

    companion object {
        /** The room's switches, as the desk's Tools (ToolsPopup.qml). */
        val SWITCHES = listOf(
            "registrationOpen" to "Teams can join", "leaderboardVisible" to "Scores visible on the TV and phones", "showScores" to "Show points (not only positions)",
            "scrambleKeypads" to "Scramble keypads (from the next question)", "waitingRoom" to "Waiting room: let teams in by hand", "teamPhotos" to "Team photos",
            "bingoPhrases" to "Bingo calls on the TV", "bingoVoice" to "Spoken bingo caller", "bingoBoard" to "Bingo board on the TV",
            "sendQuestion" to "Send Question: phones get each question when you send it", "fixedSix" to "Multiple choice: phones always show A–F",
            "askTable" to "Teams give their table number when they join", "groupBoard" to "Team groups on the TV’s leaderboard", "slidesAuto" to "Play slides after each round")

        /** The answer to read, and its note after it (a first letter's whole answer: "S · Scoville"). */
        private fun answerText(o: JSONObject): String {
            val note = o.optString("answerNote").takeIf { !o.isNull("answerNote") }.orEmpty()
            return listOf(mainAnswer(o), note).filter { it.isNotBlank() }.joinToString(" · ")
        }

        /** The answer itself: an answer sheet's lines (a music round's artist and title) when it has no single answer. */
        private fun mainAnswer(o: JSONObject): String {
            val answer = o.optString("answer").takeIf { !o.isNull("answer") } ?: ""
            val margin = o.optDouble("tolerance", 0.0).takeUnless { it.isNaN() } ?: 0.0
            if (answer.isNotEmpty() && margin > 0) return "$answer (± ${if (margin % 1.0 == 0.0) margin.toLong().toString() else margin.toString()}${if (o.optBoolean("tolerancePercent")) "%" else ""})"
            if (answer.isNotEmpty()) return if (o.isNull("unit") || o.optString("unit").isEmpty()) answer else "$answer ${o.optString("unit")}"
            val items = o.optJSONArray("items"); val answers = o.optJSONArray("itemAnswers") ?: return ""
            return List(answers.length()) { i -> answers.optString(i).takeIf { it.isNotBlank() }?.let { a -> items?.optString(i)?.takeIf { it.isNotBlank() }?.let { "$it: $a" } ?: a } }
                .filterNotNull().joinToString(" · ")
        }

        fun parse(s: JSONObject): DeckState {
            val q = s.optJSONObject("question")?.let { o ->
                val media = o.optString("media").takeIf { !o.isNull("media") } ?: ""
                DeckQuestion(o.getLong("id"), o.optString("text"), o.optString("type"), o.optString("round"),
                    o.optBoolean("open"), o.optBoolean("live"), o.optBoolean("held"), o.optBoolean("paused"), o.optBoolean("revealed"), o.optBoolean("revealing"),
                    o.optLong("remaining"), answerText(o), o.optJSONArray("clips")?.length() ?: 0,
                    Regex("""\.(mp3|ogg|wav|mp4|webm)$""", RegexOption.IGNORE_CASE).containsMatchIn(media) || o.optJSONObject("clip")?.optString("spotify").orEmpty().isNotEmpty(),
                    o.optJSONObject("buzz")?.optJSONObject("active")?.optString("name"), o.optBoolean("hideText"),
                    o.optBoolean("onTheFly"), o.optJSONArray("options")?.length() ?: 0, o.optBoolean("suddenDeath"),
                    o.optJSONObject("bingo")?.optJSONArray("shouts")?.let { a -> List(a.length()) { a.getJSONObject(it) } }.orEmpty()
                        .filter { it.optString("status") == "pending" }.map { DeckBingoCall(it.optLong("id"), it.optString("name"), it.optString("stage")) })
            }
            val everyone = s.optJSONArray("teams")?.let { a -> List(a.length()) { a.getJSONObject(it) } }.orEmpty()
                .filter { it.optBoolean("enabled", true) && it.optString("kind") != "device" }
            // `waiting` is 0 or 1 from the database, or a boolean.
            val waits = { t: JSONObject -> t.optBoolean("waiting") || t.optInt("waiting") == 1 }
            val teams = everyone.filter { !waits(it) }
            val ref = { t: JSONObject -> DeckTeamRef(t.optString("id"), t.optString("name")) }
            val settings = s.optJSONObject("settings") ?: JSONObject()
            val back = s.optJSONObject("back")
            return DeckState(
                title = s.optJSONObject("settings")?.optString("title").orEmpty().ifBlank { "BeerMat" },
                nextStep = s.optString("nextStep").takeIf { !s.isNull("nextStep") && it.isNotBlank() },
                question = q,
                teams = teams.map { DeckTeam(it.optString("name"), it.optDouble("score", 0.0), it.optInt("rank"), it.optBoolean("connected")) }.sortedWith(compareBy({ if (it.rank > 0) it.rank else 999 }, { it.name.lowercase() })),
                answered = s.optJSONArray("answers")?.length() ?: 0,
                back = back?.optString("label")?.takeIf { it.isNotBlank() }, backAnswers = back?.optInt("answers") ?: 0,
                deskOpen = s.optBoolean("deskConnected"),
                varChecks = s.optJSONArray("varChecks")?.let { a -> List(a.length()) { a.getJSONObject(it) } }.orEmpty().map { DeckVar(it.optLong("id"), it.optString("name"), it.optString("answer"), it.optInt("full", 1)) },
                revealSound = s.optJSONObject("sounds")?.optJSONObject("slots")?.optString("reveal")?.takeIf { it.isNotBlank() },
                fastRehearsal = s.optJSONObject("rehearsal")?.optJSONObject("options")?.optString("speed") == "fast",
                rehearsal = s.optJSONObject("rehearsal")?.optJSONObject("options") != null,
                nextRound = s.optJSONObject("nextRound")?.let { DeckRound(it.optString("title"), it.optString("intro")) }?.takeIf { it.intro.isNotBlank() },
                marking = s.optJSONObject("deckAnswers")?.let { m ->
                    DeckMarking(m.optLong("question"), m.optInt("full", 1), m.optBoolean("canMark"),
                        m.optJSONArray("rows")?.let { a -> List(a.length()) { a.getJSONObject(it) } }.orEmpty().map {
                            DeckAnswer(it.optString("team"), it.optString("name"), it.optString("answer"), it.optInt("points"),
                                if (it.has("canMark")) it.optBoolean("canMark") else m.optBoolean("canMark"),
                                it.optBoolean("answered", true), it.optBoolean("byHand"))
                        })
                }?.takeIf { it.question == q?.id },
                inRoom = teams.map(ref).sortedBy { it.name.lowercase() },
                waiting = everyone.filter(waits).map(ref),
                photos = everyone.filter { it.optString("photo").isNotBlank() && !it.isNull("photo") && it.optString("photo_status") == "pending" }.map(ref),
                tools = DeckTools(
                    view = settings.optString("displayMode", "auto").ifBlank { "auto" }, varCheck = settings.optString("varCheck", "round").ifBlank { "round" },
                    switches = SWITCHES.associate { (key, _) -> key to settings.optBoolean(key) },
                    timer = s.optJSONObject("timer")?.let { t -> DeckTimer(t.optInt("seconds"), t.optString("label"), t.optLong("endsAt"), if (t.isNull("remaining")) null else t.optLong("remaining")) },
                    wheels = s.optJSONArray("wheels")?.let { a -> List(a.length()) { a.getJSONObject(it) } }.orEmpty().map { w ->
                        DeckWheel(w.optString("id"), if (w.optString("kind") == "rollover") "${w.optString("name")} · ${w.optString("prize")}${w.opt("amount") ?: ""}" else w.optString("name"))
                    },
                    serverTime = s.optLong("serverTime"),
                ),
                suddenDeath = s.optJSONObject("suddenDeath")?.takeIf { !settings.optBoolean("ended") }?.let(DeckSuddenDeath::parse),
                recap = s.optJSONObject("recap")?.takeIf { it.optBoolean("active") }?.let { r ->
                    r.optJSONObject("question")?.let { rq ->
                        DeckRecap(r.optString("round"), r.optInt("shown") + 1, r.optInt("count"),
                            rq.optString("text"), answerText(rq))
                    }
                },
            )
        }
    }
}
