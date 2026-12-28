package uk.beermat.player.ui

import androidx.compose.foundation.background
import uk.beermat.player.deck.DeckTeamRef
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.Checkbox
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import uk.beermat.player.deck.DeckQuestion
import uk.beermat.player.deck.DeckStage
import uk.beermat.player.deck.DeckState
import uk.beermat.player.deck.DeckUi
import uk.beermat.player.deck.DeckViewModel

/** What the big button does next: the Qt desk's words for the server's nextStep (desk.py STEP_LABELS). */
fun stepLabel(step: String?): String = when (step) {
    "reveal" -> t("Reveal next position"); "revealFirst" -> t("Reveal the leader"); "revealSecond" -> t("Reveal second place")
    "show" -> t("Show leaderboard"); "recap" -> t("Reveal the secret round"); "recapAnswer" -> t("Reveal the next secret answer")
    "recapResults" -> t("Show the round’s results"); "finish" -> t("Finish quiz & reveal leaderboard"); "suddenDeath" -> t("Sudden Death: ask the tie-breaker"); "suddenDeathSkip" -> t("Skip Sudden Death"); "round" -> t("Start next round"); "question" -> t("Start next question")
    else -> t("Quiz finished")
}

/** Run the night: the quizmaster's phone hosting the quiz on the laptop (DeckViewModel). */
@Composable
fun DeckScreen(vm: DeckViewModel, ui: DeckUi) {
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp).testTag("deck")) {
        Text(t("Run the night"), style = MaterialTheme.typography.displaySmall)
        when (ui.stage) {
            DeckStage.Find -> DeckFind(vm, ui)
            DeckStage.Code -> DeckCode(vm, ui)
            DeckStage.Run -> ui.deck?.let { DeckRun(vm, ui, it) } ?: Text(t("Connecting…"), color = Brand.muted, modifier = Modifier.padding(vertical = 12.dp))
        }
        if (ui.message.isNotEmpty()) Text(ui.message, color = if (ui.error) Brand.bad else Brand.goldHi, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(vertical = 8.dp).testTag("deckMessage"))
    }
}

@Composable
private fun DeckFind(vm: DeckViewModel, ui: DeckUi) {
    var address by rememberSaveable { mutableStateOf(ui.address.removePrefix("http://")) }
    Text(t("Host the quiz on the laptop from this phone: the questions, the reveals and the leaderboard. The laptop keeps the TV and the sound."),
        color = Brand.muted, modifier = Modifier.padding(vertical = 8.dp))
    BigButton(if (ui.searching) t("Looking for the quiz…") else t("Find the quiz"), enabled = !ui.searching && !ui.busy, modifier = Modifier.testTag("deckFind")) { vm.search() }
    // Several of the account's laptops are running a quiz: which one.
    ui.laptops.forEach { laptop ->
        OutlinedButton({ vm.open(laptop) }, enabled = !ui.busy, modifier = Modifier.fillMaxWidth().padding(top = 8.dp).testTag("deckLaptop")) {
            Text("${laptop.optString("title", "BeerMat")} · ${laptop.optString("name")}")
        }
    }
    Text(t("Or type the laptop’s address"), color = Brand.muted, modifier = Modifier.padding(top = 16.dp))
    OutlinedTextField(address, { address = it.trim() }, singleLine = true, placeholder = { Text("192.168.1.20:3000") }, modifier = Modifier.fillMaxWidth().testTag("deckAddress"))
    OutlinedButton({ vm.connect(address) }, enabled = address.isNotBlank() && !ui.busy, modifier = Modifier.fillMaxWidth().padding(top = 8.dp)) { Text(t("Connect")) }
}

@Composable
private fun DeckCode(vm: DeckViewModel, ui: DeckUi) {
    var code by rememberSaveable { mutableStateOf("") }
    Text(t("Found {title}.", "title" to ui.title), fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 8.dp))
    Text(t("On the laptop: Settings → Phone deck → Show a code. Type it here."), color = Brand.muted, modifier = Modifier.padding(vertical = 8.dp))
    OutlinedTextField(code, { code = it.filter(Char::isDigit).take(6) }, singleLine = true, label = { Text(t("Code")) },
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword), modifier = Modifier.fillMaxWidth().testTag("deckCode"))
    Spacer(Modifier.height(12.dp))
    BigButton(t("Host this quiz"), enabled = code.length == 6 && !ui.busy, modifier = Modifier.testTag("deckSignIn")) { vm.code(code) }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DeckRun(vm: DeckViewModel, ui: DeckUi, d: DeckState) {
    var confirm by remember { mutableStateOf<String?>(null) }
    Text(d.title + if (d.rehearsal) " · " + t("Rehearsal") else "", color = Brand.muted, modifier = Modifier.padding(bottom = 12.dp))
    d.question?.let { QuestionCard(vm, ui, d, it) }
    d.suddenDeath?.let { SuddenDeathCard(vm, ui, it) { action -> confirm = action } }
    d.recap?.let { recap ->
        Column(Modifier.fillMaxWidth().padding(top = 8.dp).clip(RoundedCornerShape(14.dp)).background(Brand.panel).padding(16.dp).testTag("deckRecap")) {
            Text(t("SECRET ROUND") + " · " + recap.round, color = Brand.gold, fontWeight = FontWeight.Bold, fontSize = 13.sp, letterSpacing = 1.5.sp)
            Text(t("Question {n} of {count}", "n" to recap.n, "count" to recap.count), color = Brand.muted, fontSize = 13.sp)
            Text(recap.text, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 4.dp))
            Text(t("Answer: {answer}", "answer" to recap.answer), color = Brand.goldHi, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 6.dp))
        }
    }
    Spacer(Modifier.height(12.dp))
    // The next round's intro, to read out before starting it (the TV doesn't show it).
    d.nextRound?.let { r ->
        Column(Modifier.fillMaxWidth().padding(bottom = 12.dp).clip(RoundedCornerShape(14.dp)).background(Brand.panel).padding(14.dp).testTag("deckRoundIntro")) {
            Text(t("Read out before {round}", "round" to r.title), color = Brand.goldHi, fontWeight = FontWeight.Bold, fontSize = 13.sp)
            Text(r.intro, modifier = Modifier.padding(top = 4.dp))
        }
    }
    BigButton(stepLabel(d.nextStep), enabled = d.canNext && !ui.busy, modifier = Modifier.testTag("deckNext")) { if (d.nextStep == "finish") confirm = "finish" else if (d.nextStep == "suddenDeathSkip") confirm = "skip" else vm.next() }
    if (d.back != null) TextButton({ if (d.backAnswers > 0) confirm = "back" else vm.back() }, enabled = !ui.busy) { Text(t("Back: {step}", "step" to d.back.replaceFirstChar { it.lowercase() })) }
    if (!d.deskOpen) Text(t("The desk isn’t open on the laptop: clips, songs and sounds need it."), color = Brand.goldHi, fontSize = 13.sp)
    TeamsPanel(vm, ui, d)
    ToolsPanel(vm, ui, d)

    Text(t("Leaderboard"), style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(top = 20.dp, bottom = 6.dp))
    if (d.teams.isEmpty()) Text(t("No teams yet"), color = Brand.muted)
    for (team in d.teams) Row(Modifier.fillMaxWidth().padding(vertical = 3.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(if (team.rank > 0) "${team.rank}" else "–", color = Brand.faint, modifier = Modifier.padding(end = 10.dp))
        Text(team.name, modifier = Modifier.weight(1f), color = if (team.connected) Brand.text else Brand.faint)
        Text(team.score.let { if (it % 1.0 == 0.0) it.toLong().toString() else it.toString() }, fontWeight = FontWeight.Bold, color = Brand.goldHi)
    }
    Text(t("Marking, rounds and settings stay on the laptop’s desk."), color = Brand.faint, fontSize = 13.sp, modifier = Modifier.padding(top = 16.dp))
    OutlinedButton({ vm.leave() }, enabled = !ui.busy, modifier = Modifier.fillMaxWidth().padding(top = 8.dp)) { Text(t("Stop hosting from this phone")) }

    when (confirm) {
        "finish" -> AlertDialog({ confirm = null }, title = { Text(t("Finish quiz")) }, text = { Text(t("Finish this quiz and close answers and registration? You can resume it later.")) },
            confirmButton = { TextButton({ confirm = null; vm.next() }) { Text(t("Finish quiz & reveal leaderboard")) } }, dismissButton = { TextButton({ confirm = null }) { Text(t("Cancel")) } })
        "skip" -> AlertDialog({ confirm = null }, title = { Text(t("Skip Sudden Death")) }, text = { Text(t("Skip Sudden Death? Nobody wins the bonus point, and the quiz carries on.")) },
            confirmButton = { TextButton({ confirm = null; vm.suddenDeath("skip") }) { Text(t("Skip Sudden Death")) } }, dismissButton = { TextButton({ confirm = null }) { Text(t("Cancel")) } })
        "replace" -> AlertDialog({ confirm = null }, title = { Text(t("Replace this tie-breaker")) }, text = { Text(t("Replace this tie-breaker? Its answers are thrown away, and the point with them.")) },
            confirmButton = { TextButton({ confirm = null; vm.suddenDeath("replace") }) { Text(t("Replace this tie-breaker")) } }, dismissButton = { TextButton({ confirm = null }) { Text(t("Cancel")) } })
        "back" -> AlertDialog({ confirm = null }, title = { Text(t("Back: {step}", "step" to (d.back ?: ""))) },
            text = { Text(t("{n} team(s) have answered; those answers are thrown away.", "n" to d.backAnswers)) },
            confirmButton = { TextButton({ confirm = null; vm.back() }) { Text(t("Go back")) } }, dismissButton = { TextButton({ confirm = null }) { Text(t("Cancel")) } })
    }
}

/** What the Sudden Death card says, line by line (web/app.js renderSuddenDeath). */
internal fun suddenLines(sd: uk.beermat.player.deck.DeckSuddenDeath): List<String> = buildList {
    if (!sd.live) {
        add(when { sd.status == "skipped" -> t("Sudden Death skipped"); sd.status == "over" -> t("No longer a tie: the quiz carries on")
                   sd.enabled -> t("Sudden Death is on: {n} unused tie-breakers", "n" to sd.unused); else -> t("Sudden Death is off for this quiz") })
        if (sd.enabled && sd.short) add("⚠ " + t("{n} tie-breakers is fewer than the {m} recommended (one a scored round, and two spare)", "n" to sd.count, "m" to sd.recommended))
        return@buildList
    }
    add(t("Level for first place") + ": " + sd.teams.joinToString(", ") { (name, answered) -> name + if (sd.status == "answering" && answered) " ✓" else "" })
    if (sd.question != null) for (a in sd.answers) add("${a.name}: ${a.value} · " + (if (a.distance == "0") t("Spot on!") else t("{n} away", "n" to a.distance)) + if (a.points > 0) " · +1" else "")
    when (sd.status) {
        "won" -> sd.winner?.let { add("🏆 " + t("{team} wins the bonus point", "team" to it) + ": " + t("+1 POINT")); add(t("Marked wrong? Give a team the point under its answer: it moves from the other team.")) }
        "tied" -> add(t("Equally close: {teams} play another tie-breaker", "teams" to sd.stillTied.joinToString(", ")))
        "none" -> add(t("Nobody has won it: ask again, use another tie-breaker, or skip."))
    }
    if (sd.unmarked > 0) add("⚠ " + t("{n} answers in this round haven’t been marked yet: mark them first, they could change the tie.", "n" to sd.unmarked))
    if (sd.canStart && sd.next != null) add(t("Next question: {question}", "question" to sd.next))
    if (sd.exhausted && sd.blocking) add("⚠ " + t("No unused tie-breakers left: add more in Quizzes, or skip Sudden Death."))
}

/** Round-End Sudden Death: who's level, how close each answer was, and its controls. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SuddenDeathCard(vm: DeckViewModel, ui: DeckUi, sd: uk.beermat.player.deck.DeckSuddenDeath, ask: (String) -> Unit) {
    if (!sd.live) return Column(Modifier.padding(top = 8.dp).testTag("deckSudden")) { suddenLines(sd).forEach { Text(it, color = Brand.muted, fontSize = 13.sp) } }
    Column(Modifier.fillMaxWidth().padding(top = 8.dp).clip(RoundedCornerShape(14.dp)).background(Brand.raised).padding(16.dp).testTag("deckSudden"), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(t("SUDDEN DEATH") + if (sd.round.isBlank()) "" else " · " + sd.round, color = Brand.goldHi, fontWeight = FontWeight.Bold, letterSpacing = 1.5.sp)
        suddenLines(sd).forEach { Text(it, color = if (it.startsWith("⚠") || it.startsWith("🏆")) Brand.goldHi else Brand.text) }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (sd.canStart) OutlinedButton({ vm.suddenDeath("start") }, enabled = !ui.busy, modifier = Modifier.testTag("deckSuddenStart")) { Text(if (sd.status == "ready") t("Ask the tie-breaker") else t("Ask another tie-breaker")) }
            if (sd.canRetry) OutlinedButton({ vm.suddenDeath("retry") }, enabled = !ui.busy) { Text(t("Ask it again")) }
            if (sd.canReplace && sd.status == "ready") OutlinedButton({ vm.suddenDeath("replace") }, enabled = !ui.busy) { Text(t("Use a different one")) }
            else if (sd.canReplace && sd.status in setOf("answering", "won")) OutlinedButton({ ask("replace") }, enabled = !ui.busy) { Text(t("Replace this tie-breaker")) }
            if (sd.canSkip) OutlinedButton({ ask("skip") }, enabled = !ui.busy, modifier = Modifier.testTag("deckSuddenSkip")) { Text(t("Skip Sudden Death")) }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun QuestionCard(vm: DeckViewModel, ui: DeckUi, d: DeckState, q: DeckQuestion) {
    // The countdown, ticking here between the server's updates.
    var left by remember(q.id, q.remaining, q.paused) { mutableLongStateOf(q.remaining) }
    LaunchedEffect(q.id, q.remaining, q.open, q.paused) { while (q.open && !q.paused && left > 0) { delay(1000); left = maxOf(0, left - 1000) } }
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(Brand.panel).padding(16.dp)) {
        if (q.round.isNotBlank()) Text(q.round, color = Brand.faint, fontSize = 13.sp)
        Text(q.text, style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(vertical = 6.dp).testTag("deckQuestion"))
        if (q.hideText && !q.revealed) Text(t("Read it out: the TV and phones don’t show the wording until the answer is revealed."),
            color = Brand.goldHi, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(bottom = 6.dp).testTag("deckReadItOut"))
        val status = when {
            q.held -> t("Waiting to be sent to the phones")
            q.paused -> t("Paused")
            q.open -> t("Open: {s}s left", "s" to (left + 999) / 1000)
            q.revealing -> t("Drum roll…")
            q.revealed -> t("Answer: {answer}", "answer" to q.answer)
            else -> t("Closed")
        }
        Text(status, color = if (q.open) Brand.good else Brand.goldHi, fontWeight = FontWeight.SemiBold)
        Text(t("{n} of {total} teams answered", "n" to d.answered, "total" to if (q.suddenDeath) d.suddenDeath?.teams?.size ?: 0 else d.teams.size), color = Brand.muted, fontSize = 13.sp)
        if (!q.revealed && q.answer.isNotBlank()) Text(t("Answer: {answer}", "answer" to q.answer), color = Brand.faint, fontSize = 13.sp)
        // VAR Check: teams' appeals waiting for a ruling.
        d.varChecks.forEach { v ->
            Text(t("📺 VAR Check: {team} answered “{answer}”", "team" to v.team, "answer" to v.answer.ifBlank { "–" }), color = Brand.goldHi, modifier = Modifier.padding(top = 10.dp))
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton({ vm.ruleVar(v.id, "overturned") }, enabled = !ui.busy, modifier = Modifier.testTag("deckVarOverturn")) { Text(t("Overturn (+{n})", "n" to v.full)) }
                OutlinedButton({ vm.ruleVar(v.id, "stands") }, enabled = !ui.busy) { Text(t("Decision stands")) }
            }
        }
        FlowRow(Modifier.padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            val busy = ui.busy
            if (d.canSend) OutlinedButton(vm::send, enabled = !busy) { Text(t("Send question")) }
            if (d.canPause) OutlinedButton(vm::pause, enabled = !busy) { Text(t("Pause timer")) }
            if (d.canResume) OutlinedButton(vm::resume, enabled = !busy) { Text(t("Resume timer")) }
            if (d.canClose) OutlinedButton(vm::close, enabled = !busy, modifier = Modifier.testTag("deckClose")) { Text(t("Close answers")) }
            if (d.canReveal) OutlinedButton(vm::reveal, enabled = !busy, modifier = Modifier.testTag("deckReveal")) { Text(t("Reveal answer")) }
        }
        // The round's own controls; what plays, plays from the laptop.
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            val busy = ui.busy || !d.deskOpen
            when (q.type) {
                "clips", "sequence" -> if (q.live && q.clips > 0) {
                    OutlinedButton({ vm.desk("playClips") }, enabled = !busy) { Text(t("Play all clips")) }
                    for (i in 0 until q.clips) OutlinedButton({ vm.desk("playClip", i) }, enabled = !busy) { Text(t("Clip {n}", "n" to i + 1)) }
                    OutlinedButton({ vm.desk("stopClips") }, enabled = !busy) { Text(t("Stop")) }
                }
                "bingo" -> OutlinedButton({ vm.desk("callNumber") }, enabled = !busy) { Text(t("Call next number")) }
                "musicbingo" -> {
                    OutlinedButton({ vm.desk("callNumber") }, enabled = !busy) { Text(t("Next song")) }
                    OutlinedButton({ vm.desk("replaySong") }, enabled = !busy) { Text(t("Play this song again")) }
                }
                "buzzer" -> q.buzzing?.let { name ->
                    Text(t("{team} buzzed", "team" to name), fontWeight = FontWeight.Bold, modifier = Modifier.align(Alignment.CenterVertically))
                    OutlinedButton({ vm.buzz("correct") }, enabled = !ui.busy) { Text(t("Correct")) }
                    OutlinedButton({ vm.buzz("wrong") }, enabled = !ui.busy) { Text(t("Wrong")) }
                    OutlinedButton({ vm.buzz("pass") }, enabled = !ui.busy) { Text(t("Pass")) }
                }
            }
            if (q.audio) {
                OutlinedButton({ vm.desk("playAudio") }, enabled = !busy) { Text(t("Play the sound again")) }
                OutlinedButton({ vm.desk("pauseAudio") }, enabled = !busy) { Text(t("Pause or carry on")) }
            }
        }
        // A team's BINGO call, checked here as on the desk.
        q.bingoCalls.forEach { c ->
            Text(t("{team} called BINGO ({stage})", "team" to c.name, "stage" to t(BINGO_STAGES[c.stage] ?: c.stage)), fontWeight = FontWeight.Bold, color = Brand.goldHi, modifier = Modifier.padding(top = 10.dp))
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton({ vm.bingoVerdict(c, true) }, enabled = !ui.busy, modifier = Modifier.testTag("deckBingoYes")) { Text(t("✓ Yes, it’s a bingo")) }
                OutlinedButton({ vm.bingoVerdict(c, false) }, enabled = !ui.busy, modifier = Modifier.testTag("deckBingoNo")) { Text(t("✗ No")) }
            }
        }
        // A question on the fly, closed with no answer yet: its answer marks the teams.
        if (d.flyNeedsAnswer) {
            var answer by remember(q.id) { mutableStateOf("") }
            OutlinedTextField(answer, { answer = it.take(300) }, label = { Text(t("The answer to the question on the fly")) }, singleLine = true, modifier = Modifier.fillMaxWidth().padding(top = 10.dp).testTag("deckFlyAnswer"))
            OutlinedButton({ vm.setFlyAnswer(answer) }, enabled = !ui.busy && answer.isNotBlank()) { Text(t("Set the answer and mark")) }
        }
        d.marking?.let { TeamAnswers(vm, ui, it, q.suddenDeath) }
    }
}

private val BINGO_STAGES = mapOf("line" to "Line", "twoLines" to "Two lines", "fullHouse" to "Full house")

/** What each team answered, with its points; the quizmaster overrules a mark as soon as the team locks its answer in. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TeamAnswers(vm: DeckViewModel, ui: DeckUi, m: uk.beermat.player.deck.DeckMarking, onePoint: Boolean = false) {
    m.rows.forEach { a ->
        Column(Modifier.fillMaxWidth().padding(top = 8.dp).clip(RoundedCornerShape(12.dp)).background(Brand.raised).padding(12.dp).testTag("deckTeamAnswer")) {
            Row(Modifier.fillMaxWidth()) {
                Text(a.name, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                Text(t("{n} pts", "n" to a.points), color = if (a.points > 0) Brand.good else Brand.muted)
            }
            if (a.answered) Text(a.answer.ifBlank { "–" }, modifier = Modifier.padding(top = 2.dp))
            else Text(t(if (a.byHand) "Marked by hand" else "No answer yet"), color = Brand.muted, modifier = Modifier.padding(top = 2.dp))
            if (a.canMark) FlowRow(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                OutlinedButton({ vm.mark(a, m.full) }, enabled = !ui.busy, modifier = Modifier.testTag("deckMarkRight")) { Text("✓ " + t("Right")) }
                OutlinedButton({ vm.mark(a, 0) }, enabled = !ui.busy) { Text("✗ " + t("Wrong")) }
                // Sudden Death is worth its one point: right or wrong is all there is.
                if (!onePoint) {
                    OutlinedButton({ vm.mark(a, a.points - 1) }, enabled = !ui.busy) { Text("−1") }
                    OutlinedButton({ vm.mark(a, a.points + 1) }, enabled = !ui.busy) { Text("+1") }
                }
            }
            // Once answers close: the team's answer in the TV's spotlight.
            if (m.canMark && a.answered) OutlinedButton({ vm.spotlight(a) }, enabled = !ui.busy, modifier = Modifier.padding(top = 6.dp).testTag("deckSpotlight")) { Text(t("📺 Show on TV")) }
        }
    }
}

/** A part of the deck that opens with a tap (Teams, Tools), with a count of what's waiting. */
@Composable
private fun Panel(title: String, tag: String, alert: Int = 0, content: @Composable () -> Unit) {
    var open by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().padding(top = 12.dp).clip(RoundedCornerShape(14.dp)).background(Brand.panel).padding(14.dp)) {
        Row(Modifier.fillMaxWidth().clickable { open = !open }.testTag(tag), verticalAlignment = Alignment.CenterVertically) {
            Text((if (open) "▾ " else "▸ ") + title, style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
            if (alert > 0) Text("$alert", color = Brand.onAccent, fontWeight = FontWeight.Bold, modifier = Modifier.clip(RoundedCornerShape(99.dp)).background(Brand.gold).padding(horizontal = 8.dp))
        }
        if (open) Column(Modifier.padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) { content() }
    }
}

@Composable
private fun Heading(text: String) = Text(text, fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 10.dp))

/** A team to choose, from the teams in the room. */
@Composable
private fun TeamPicker(teams: List<DeckTeamRef>, chosen: DeckTeamRef?, tag: String, choose: (DeckTeamRef) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        OutlinedButton({ open = true }, modifier = Modifier.fillMaxWidth().testTag(tag)) { Text(chosen?.name ?: t("Choose a team")) }
        DropdownMenu(open, { open = false }) { teams.forEach { team -> DropdownMenuItem({ Text(team.name) }, { choose(team); open = false }) } }
    }
}

/** The waiting room, photos to approve and score corrections (the desk's Teams & marking). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TeamsPanel(vm: DeckViewModel, ui: DeckUi, d: DeckState) = Panel(t("Teams"), "deckTeams", d.waiting.size + d.photos.size) {
    if (d.waiting.isNotEmpty()) {
        Text(t("{n} team(s) waiting to be let in", "n" to d.waiting.size), color = Brand.muted)
        BigButton(t("Let everyone in"), enabled = !ui.busy, modifier = Modifier.testTag("deckAdmitAll")) { vm.admitAll() }
        d.waiting.forEach { team -> Row(verticalAlignment = Alignment.CenterVertically) { Text(team.name, Modifier.weight(1f)); OutlinedButton({ vm.admit(team) }, enabled = !ui.busy) { Text(t("Let in")) } } }
    }
    d.photos.forEach { team ->
        Text(t("{team}’s photo", "team" to team.name))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton({ vm.photo(team, true) }, enabled = !ui.busy) { Text(t("Approve")) }
            OutlinedButton({ vm.photo(team, false) }, enabled = !ui.busy) { Text(t("Reject")) }
        }
    }
    Heading(t("Correct a score"))
    var team by remember { mutableStateOf<DeckTeamRef?>(null) }
    var points by rememberSaveable { mutableStateOf("") }
    var reason by rememberSaveable { mutableStateOf("") }
    TeamPicker(d.inRoom, team?.takeIf { it in d.inRoom }, "deckAdjustTeam") { team = it }
    OutlinedTextField(points, { points = it.take(4) }, label = { Text(t("Points (+ or −)")) }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = Modifier.fillMaxWidth().testTag("deckAdjustPoints"))
    OutlinedTextField(reason, { reason = it.take(200) }, label = { Text(t("Reason (shown in the results)")) }, singleLine = true, modifier = Modifier.fillMaxWidth().testTag("deckAdjustReason"))
    BigButton(t("Correct score"), enabled = !ui.busy) { if (vm.adjust(team, points, reason)) { points = ""; reason = "" } }
}

private val VIEWS = listOf("auto" to "Auto: join, questions, and the leaderboard when you show it", "join" to "How to join (QR codes)", "leaderboard" to "Leaderboard",
    "question" to "Question & media", "wheel" to "Spin the wheel", "winner" to "Winner celebration", "slides" to "Slides", "blank" to "Blank screen")
private val VAR_LIMITS = listOf("round" to "One per team each round", "night" to "One per team each night", "any" to "No limit", "off" to "Off")
private val FLY_TYPES = listOf("choice" to "Multiple choice", "letter" to "Letter", "number" to "Number", "text" to "Typed answer")

/** One of a few choices, shown as a button that opens the list. */
@Composable
private fun Choice(options: List<Pair<String, String>>, value: String, tag: String, choose: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        OutlinedButton({ open = true }, modifier = Modifier.fillMaxWidth().testTag(tag)) { Text(t(options.firstOrNull { it.first == value }?.second ?: value)) }
        DropdownMenu(open, { open = false }) { options.forEach { (key, label) -> DropdownMenuItem({ Text(t(label)) }, { choose(key); open = false }) } }
    }
}

@Composable
private fun NumberField(value: String, label: String, tag: String, modifier: Modifier = Modifier, change: (String) -> Unit) =
    OutlinedTextField(value, { change(it.take(6)) }, label = { Text(label) }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = modifier.testTag(tag))

/** The desk's Tools button: what the TV shows, wheels, the countdown, Fast Track, a question on the fly, the room. */
@Composable
private fun ToolsPanel(vm: DeckViewModel, ui: DeckUi, d: DeckState) = Panel(t("Tools"), "deckTools") {
    val tools = d.tools
    Text(t("The TV shows"), color = Brand.muted)
    Choice(VIEWS, tools.view, "deckTvView") { vm.setView(it) }
    Heading(t("Spin the wheel"))
    NumberWheel(vm, ui)
    var items by rememberSaveable { mutableStateOf("") }
    OutlinedTextField(items, { items = it.take(3600) }, label = { Text(t("Your own list (one per line)")) }, minLines = 3, modifier = Modifier.fillMaxWidth().testTag("deckWheelItems"))
    OutlinedButton({ vm.spinList(items) }, enabled = !ui.busy, modifier = Modifier.fillMaxWidth()) { Text(t("Spin on the TV")) }
    OutlinedButton({ vm.spinTeams() }, enabled = !ui.busy, modifier = Modifier.fillMaxWidth().testTag("deckTeamWheel")) { Text(t("Teams, weighted")) }
    tools.wheels.forEach { w -> Row(verticalAlignment = Alignment.CenterVertically) { Text(w.name, Modifier.weight(1f)); OutlinedButton({ vm.spinSaved(w.id) }, enabled = !ui.busy) { Text(t("Spin")) } } }
    Heading(t("Countdown on the TV"))
    CountdownTool(vm, ui, tools)
    Heading(t("Fast Track"))
    Text(t("A comeback, when the room has earned one: a team jumps into first place, or spins the Fast Track wheel for its prize."), color = Brand.muted, fontSize = 13.sp)
    var fast by remember { mutableStateOf<DeckTeamRef?>(null) }
    TeamPicker(d.inRoom, fast?.takeIf { it in d.inRoom }, "deckFastTeam") { fast = it }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedButton({ vm.fastTrack(fast?.id, true) }, enabled = !ui.busy, modifier = Modifier.weight(1f).testTag("deckFastFirst")) { Text(t("Into first place")) }
        OutlinedButton({ vm.fastTrack(fast?.id, false) }, enabled = !ui.busy, modifier = Modifier.weight(1f)) { Text(t("Spin the Fast Track wheel")) }
    }
    Heading(t("A question on the fly"))
    OnTheFlyTool(vm, ui)
    Heading(t("The room"))
    DeckState.SWITCHES.forEach { (key, label) ->
        Row(Modifier.fillMaxWidth().clickable(enabled = !ui.busy) { vm.setSwitch(key, tools.switches[key] != true) }.testTag("deckSwitch-$key"), verticalAlignment = Alignment.CenterVertically) {
            Checkbox(tools.switches[key] == true, { vm.setSwitch(key, it) }, enabled = !ui.busy)
            Text(t(label), Modifier.weight(1f))
        }
    }
    Text(t("VAR Check (teams appeal their marking)"), color = Brand.muted)
    Choice(VAR_LIMITS, tools.varCheck, "deckVarLimit") { vm.setVarCheck(it) }
}

/** A countdown on the TV: started here, then paused, carried on or removed. */
@Composable
private fun CountdownTool(vm: DeckViewModel, ui: DeckUi, tools: uk.beermat.player.deck.DeckTools) {
    val timer = tools.timer
    if (timer == null) {
        var minutes by rememberSaveable { mutableStateOf("5") }
        var seconds by rememberSaveable { mutableStateOf("0") }
        var label by rememberSaveable { mutableStateOf("") }
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            NumberField(minutes, t("Minutes"), "deckTimerMinutes", Modifier.weight(1f)) { minutes = it }
            NumberField(seconds, t("Seconds"), "deckTimerSeconds", Modifier.weight(1f)) { seconds = it }
        }
        OutlinedTextField(label, { label = it.take(100) }, label = { Text(t("Label")) }, placeholder = { Text(t("Hand in your answer sheets")) }, singleLine = true, modifier = Modifier.fillMaxWidth())
        BigButton(t("Start"), enabled = !ui.busy, modifier = Modifier.testTag("deckTimerStart")) { vm.startTimer(minutes, seconds, label) }
    } else {
        val paused = timer.remaining != null
        // Ticks here between the laptop's updates (its clock, less the difference from this phone's).
        val skew = remember(tools.serverTime) { tools.serverTime - System.currentTimeMillis() }
        var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
        LaunchedEffect(timer, paused) { while (!paused) { delay(500); now = System.currentTimeMillis() } }
        val left = ((timer.remaining ?: (timer.endsAt - now - skew)).coerceAtLeast(0) + 999) / 1000
        Text("${timer.label.ifBlank { t("Countdown on the TV") }} · ${left / 60}:${(left % 60).toString().padStart(2, '0')}${if (paused) " · " + t("Paused") else ""}", fontWeight = FontWeight.Bold, color = Brand.goldHi)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton({ vm.pauseTimer(paused) }, enabled = !ui.busy, modifier = Modifier.weight(1f)) { Text(if (paused) t("Resume") else t("Pause")) }
            OutlinedButton({ vm.stopTimer() }, enabled = !ui.busy, modifier = Modifier.weight(1f).testTag("deckTimerStop")) { Text(t("Remove")) }
        }
    }
}

/** A question that isn't in the quiz: its kind, options, seconds and points; its answer is set once answers close. */
@Composable
private fun OnTheFlyTool(vm: DeckViewModel, ui: DeckUi) {
    Text(t("Read out a question that isn’t in the quiz; set its answer once answers close."), color = Brand.muted, fontSize = 13.sp)
    var type by rememberSaveable { mutableStateOf("choice") }
    var options by rememberSaveable { mutableStateOf("4") }
    var seconds by rememberSaveable { mutableStateOf("30") }
    var points by rememberSaveable { mutableStateOf("1") }
    Text(t("Answered with"), color = Brand.muted)
    Choice(FLY_TYPES, type, "deckFlyType") { type = it }
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        if (type == "choice") NumberField(options, t("Options"), "deckFlyOptions", Modifier.weight(1f)) { options = it }
        NumberField(seconds, t("Seconds"), "deckFlySeconds", Modifier.weight(1f)) { seconds = it }
        NumberField(points, t("Points"), "deckFlyPoints", Modifier.weight(1f)) { points = it }
    }
    BigButton(t("Ask it now"), enabled = !ui.busy, modifier = Modifier.testTag("deckFlyAsk")) {
        vm.askOnTheFly(type, options.toIntOrNull() ?: 4, seconds.toIntOrNull() ?: 30, points.toIntOrNull() ?: 1)
    }
}

/** A random number from the first number typed to the last, spun on the TV's wheel. */
@Composable
private fun NumberWheel(vm: DeckViewModel, ui: DeckUi) {
    var from by rememberSaveable { mutableStateOf("1") }
    var to by rememberSaveable { mutableStateOf("10") }
    Column(Modifier.fillMaxWidth().testTag("deckNumberWheel")) {
        Text(t("Random number"), color = Brand.muted)
        Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            OutlinedTextField(from, { from = it.take(6) }, label = { Text(t("From")) }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = Modifier.weight(1f).testTag("wheelFrom"))
            OutlinedTextField(to, { to = it.take(6) }, label = { Text(t("To")) }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = Modifier.weight(1f).testTag("wheelTo"))
        }
        BigButton(t("🎡 Spin the wheel"), enabled = !ui.busy, modifier = Modifier.testTag("wheelSpin")) { vm.spinNumber(from, to) }
    }
}
