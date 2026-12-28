package uk.beermat.player

import android.graphics.Bitmap
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * Round-End Sudden Death on a team's phone, against a quiz server of its own (scripts/ui-test.sh passes suddenServer
 * and suddenHostKey): level for first place, the phone answers the tie-breaker and wins the point; when two other teams
 * are level, it only watches. Screenshots go to the app's files folder.
 */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class SuddenDeathUiTest {
    private val composeRule = createAndroidComposeRule<MainActivity>()
    @get:Rule val chain: org.junit.rules.RuleChain = org.junit.rules.RuleChain.outerRule(FreshApp()).around(composeRule)
    private val rule get() = composeRule
    private val args = InstrumentationRegistry.getArguments()
    private val server = args.getString("suddenServer") ?: ""
    private val desk = args.getString("suddenHostKey") ?: ""

    private fun call(route: String, body: JSONObject = JSONObject(), key: String = desk): JSONObject {
        val c = URL(server + route).openConnection() as HttpURLConnection
        c.requestMethod = "POST"; c.doOutput = true
        c.setRequestProperty("Content-Type", "application/json"); c.setRequestProperty("Authorization", "Bearer $key")
        c.outputStream.use { it.write(body.toString().toByteArray()) }
        val text = (if (c.responseCode < 300) c.inputStream else c.errorStream).bufferedReader().readText()
        check(c.responseCode < 300) { "$route: ${c.responseCode} $text" }
        return JSONObject(text)
    }

    private fun shot(name: String) {
        rule.waitForIdle()
        val bitmap = InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot() ?: return
        File(rule.activity.getExternalFilesDir("shots")!!, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun waitText(text: String, timeout: Long = 20000) = rule.waitUntilAtLeastOneExists(hasText(text, substring = true), timeout)
    private fun state() = call("/api/host/state")
    private val current: Any get() = state().optJSONObject("question")?.get("id") ?: JSONObject.NULL
    private fun next() = call("/api/host/next", JSONObject().put("expectedQuestion", current))
    private fun answer(secret: String, value: String) = call("/api/answer", JSONObject().put("question", current).put("value", value), secret)
    private fun closeAndReveal() {
        val q = current
        call("/api/host/close", JSONObject().put("expectedQuestion", q))
        call("/api/host/reveal", JSONObject().put("question", q).put("revealed", true).put("delay", 0))
    }

    private fun type(text: String) {
        rule.waitUntilAtLeastOneExists(hasTestTag("answer"), 15000)
        rule.onNodeWithTag("answer").performScrollTo().performTextInput(text)
        rule.onNodeWithText("Lock in answer").performScrollTo().performClick()
        rule.waitUntilAtLeastOneExists(hasTestTag("lock-yes"), 10000)
        rule.onNodeWithTag("lock-yes").performClick()
        waitText("Final answer received")
    }

    @Test fun playsATieBreakerThenWatchesOne() {
        assumeTrue("run by scripts/ui-test.sh", server.isNotEmpty())
        val question = """"type": "text", "seconds": 300, "points": 2, "answer": "yes""""
        call("/api/host/new-event", JSONObject().put("questions", "load").put("quiz", JSONObject("""{"title": "Sudden quiz", "rounds": [
            {"id": "r1", "title": "Round 1", "questions": [{"id": "a", "text": "First question?", $question}]},
            {"id": "r2", "title": "Round 2", "questions": [{"id": "b", "text": "Second question?", $question}]}],
            "suddenDeath": {"enabled": true, "seconds": 300, "questions": [{"id": "s1", "text": "How tall is the Eiffel Tower?", "answer": "330", "unit": "metres"},
                {"id": "s2", "text": "How many bones has an adult?", "answer": "206", "unit": "bones"}]}}""")))
        call("/api/host/settings", JSONObject().put("waitingRoom", false))
        waitText("Scan the code on the TV")
        rule.onNodeWithTag("address").performTextInput(server.removePrefix("http://"))
        rule.onNodeWithText("Connect").performClick()
        waitText("Pick a team name")
        rule.onNodeWithTag("teamName").performTextInput("Android Aces")
        rule.onNodeWithText("Join the quiz").performClick()
        waitText("You’re in!")
        val (bears, owls) = listOf("Bears", "Owls").map { call("/api/join", JSONObject().put("name", it)).getString("secret") }

        // Round 1: the phone and Bears are level for first.
        next(); waitText("First question?")
        type("yes"); answer(bears, "yes"); answer(owls, "no"); closeAndReveal()
        waitText("You’re level for first place!"); shot("sudden-level")
        next(); waitText("How tall is the Eiffel Tower?"); waitText("The closest answer wins one bonus point")
        waitText("Your number in metres (closest wins)"); shot("sudden-playing")
        type("325"); answer(bears, "300"); closeAndReveal()
        waitText("Android Aces wins the bonus point"); waitText("Answer: 330 metres"); shot("sudden-won")

        // Round 2: Bears catch up with a point of the desk's; the phone falls behind and only watches.
        next(); waitText("Second question?")
        type("no"); answer(bears, "yes"); answer(owls, "yes")
        val teams = state().getJSONArray("teams").let { a -> (0 until a.length()).map(a::getJSONObject) }
        call("/api/host/adjust", JSONObject().put("team", teams.first { it.getString("name") == "Owls" }.getString("id")).put("points", 2).put("reason", "Test"))
        closeAndReveal()
        waitText("The joint leaders (Bears, Owls) are competing"); next()
        waitText("How many bones has an adult?")
        rule.waitForIdle()
        assertEquals("nothing to answer with", 0, rule.onAllNodesWithTag("answer").fetchSemanticsNodes().size)
        waitText("s remaining"); shot("sudden-watching")
        answer(bears, "200"); answer(owls, "300"); closeAndReveal()
        waitText("Bears wins the bonus point"); shot("sudden-watched")
        assertEquals(5, state().getJSONArray("teams").let { a -> (0 until a.length()).map(a::getJSONObject) }.first { it.getString("name") == "Bears" }.getInt("score"))
    }
}
