package uk.beermat.player

import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Assume.assumeTrue
import org.junit.Test
import uk.beermat.player.deck.DeckState
import uk.beermat.player.net.QuizError
import uk.beermat.player.net.QuizServer
import java.io.File

/**
 * Run the night (the phone deck) against the real quiz server (tests/fixtures/serve.mjs): the phone signs in with the
 * desk's code, reads the quiz as DeckState, and opens, closes and reveals a question as the Qt desk does. Clips and
 * songs are asked of the desk, which must be open. Skipped when Node isn't installed.
 */
class DeckIntegrationTest {
    private var process: Process? = null

    @After fun stop() { process?.outputStream?.close(); process?.waitFor() }

    @Test fun aPhoneHostsTheQuizWithTheDesksCode() = runBlocking {
        val root = File("../../..").canonicalFile
        assumeTrue("Node.js is needed for this test", runCatching { ProcessBuilder("node", "--version").start().waitFor() == 0 }.getOrDefault(false))
        val p = ProcessBuilder("node", "--disable-warning=ExperimentalWarning", "tests/fixtures/serve.mjs", "pro").directory(root).redirectErrorStream(true).start()
        process = p
        val ready = JSONObject(p.inputStream.bufferedReader().readLine() ?: error("the test server didn't start"))
        val server = QuizServer("127.0.0.1:${ready.getInt("port")}")
        val desk = ready.getString("hostKey")

        val hello = server.deckHello()
        assertTrue(hello.optString("venueKey").isNotBlank())
        try { server.deckLogin("Phone", code = "000000"); fail("no code shown yet") } catch (e: QuizError) { assertEquals(403, e.status) }
        val code = server.host(desk, "deck-code").getString("code")
        val key = server.deckLogin("Dan’s phone", code = code)

        var d = DeckState.parse(server.host(key, "state"))
        assertEquals(hello.optString("title"), d.title)
        assertEquals("question", d.nextStep); assertTrue(d.canNext); assertNull(d.question)
        assertFalse("the desk isn't open", d.deskOpen)

        server.host(key, "next", JSONObject().put("expectedQuestion", JSONObject.NULL))
        d = DeckState.parse(server.host(key, "state"))
        val q = d.question!!
        assertEquals("Which planet is known as the Red Planet?", q.text)
        assertTrue(q.open); assertTrue(d.canClose); assertFalse("Next waits while the question is open", d.canNext); assertFalse(d.canReveal)
        assertEquals("Mars", q.answer)

        server.host(key, "close", JSONObject().put("expectedQuestion", q.id))
        d = DeckState.parse(server.host(key, "state"))
        assertTrue(d.canReveal); assertFalse(d.canClose)
        server.host(key, "reveal", JSONObject().put("question", q.id).put("revealed", true).put("delay", 0))
        d = DeckState.parse(server.host(key, "state"))
        assertTrue(d.question!!.revealed); assertFalse(d.canReveal)
        assertEquals("question", d.nextStep); assertTrue(d.canNext)
        assertTrue("Back is offered", d.back != null)

        // Read it out first: with Send Question on, Next opens the question held; Send starts it.
        server.host(key, "settings", JSONObject().put("sendQuestion", true))
        server.host(key, "next", JSONObject().put("expectedQuestion", q.id))
        d = DeckState.parse(server.host(key, "state"))
        assertTrue("held", d.question!!.held); assertTrue(d.canSend); assertFalse("no Pause before Send", d.canPause); assertFalse(d.canNext)
        server.host(key, "send")
        d = DeckState.parse(server.host(key, "state"))
        assertFalse(d.question!!.held); assertTrue(d.question!!.open); assertFalse(d.canSend); assertTrue(d.canPause)
        server.host(key, "close", JSONObject().put("expectedQuestion", d.question!!.id))
        server.host(key, "settings", JSONObject().put("sendQuestion", false))
        // Wording only the desk shows (hideText): the phone has it, and knows to say read it out.
        server.host(key, "open", JSONObject().put("text", "Which word is spelt S-E-C-R-E-T?").put("type", "text").put("answer", "secret").put("hideText", true).put("seconds", 30).put("points", 1))
        d = DeckState.parse(server.host(key, "state"))
        assertTrue(d.question!!.hideText); assertEquals("Which word is spelt S-E-C-R-E-T?", d.question!!.text)
        server.host(key, "close", JSONObject().put("expectedQuestion", d.question!!.id))

        // The desk's Tools and Teams from the phone: what the TV shows, the countdown, the room's switches, the waiting
        // room, a score correction, Fast Track, a question on the fly and a BINGO call.
        server.host(key, "settings", JSONObject().put("displayMode", "blank").put("varCheck", "night").put("waitingRoom", true))
        server.host(key, "timer", JSONObject().put("action", "start").put("seconds", 90).put("label", "Sheets in"))
        server.host(desk, "wheels", JSONObject().put("action", "save").put("wheel", JSONObject().put("kind", "custom").put("name", "Snacks").put("items", org.json.JSONArray(listOf("Crisps", "Nuts")))))
        val late = server.join("Latecomers")
        d = DeckState.parse(server.host(key, "state"))
        assertEquals("blank", d.tools.view); assertEquals("night", d.tools.varCheck); assertEquals(true, d.tools.switches["waitingRoom"])
        assertEquals(90, d.tools.timer!!.seconds); assertEquals("Sheets in", d.tools.timer!!.label); assertNull(d.tools.timer!!.remaining)
        assertEquals(listOf("Snacks"), d.tools.wheels.map { it.name })
        assertEquals(listOf("Latecomers"), d.waiting.map { it.name }); assertFalse(d.inRoom.any { it.name == "Latecomers" })
        server.host(key, "team", JSONObject().put("id", d.waiting[0].id).put("action", "admit"))
        server.host(key, "wheel", JSONObject().put("saved", d.tools.wheels[0].id))
        d = DeckState.parse(server.host(key, "state"))
        assertTrue(d.waiting.isEmpty()); val latecomers = d.inRoom.first { it.name == "Latecomers" }
        server.host(key, "adjust", JSONObject().put("team", latecomers.id).put("points", 3).put("reason", "Bought a round"))
        server.host(key, "fasttrack", JSONObject().put("team", latecomers.id).put("action", "first"))
        assertEquals("Latecomers", DeckState.parse(server.host(key, "state")).teams.first().name)
        server.host(key, "fly", JSONObject().put("type", "letter").put("seconds", 30).put("points", 1))
        server.answer(late.secret, DeckState.parse(server.host(key, "state")).question!!.id, "C")
        server.host(key, "close", JSONObject().put("expectedQuestion", DeckState.parse(server.host(key, "state")).question!!.id))
        d = DeckState.parse(server.host(key, "state"))
        assertTrue("the question on the fly needs its answer", d.flyNeedsAnswer)
        server.host(key, "fly/answer", JSONObject().put("question", d.question!!.id).put("answer", "c"))
        assertFalse(DeckState.parse(server.host(key, "state")).flyNeedsAnswer)
        server.host(key, "open", JSONObject().put("text", "Eyes down").put("type", "bingo").put("seconds", 600).put("points", 2).put("mode", "line"))
        server.bingo(late.secret, DeckState.parse(server.host(key, "state")).question!!.id)
        d = DeckState.parse(server.host(key, "state"))
        assertEquals(listOf("Latecomers" to "line"), d.question!!.bingoCalls.map { it.name to it.stage })
        server.host(key, "bingo-verdict", JSONObject().put("shout", d.question!!.bingoCalls[0].id).put("correct", false))
        assertTrue(DeckState.parse(server.host(key, "state")).question!!.bingoCalls.isEmpty())
        server.host(key, "close", JSONObject().put("expectedQuestion", d.question!!.id))
        server.host(key, "timer", JSONObject().put("action", "stop"))
        server.host(key, "settings", JSONObject().put("displayMode", "auto").put("waitingRoom", false))

        // Clips and songs play from the laptop: with no desk open, the phone is told so.
        try { server.host(key, "deck-command", JSONObject().put("action", "playClips")); fail("no desk") } catch (e: QuizError) { assertEquals(409, e.status) }

        // The desk lists the phone and can take it off.
        val decks = server.host(desk, "state").getJSONArray("decks")
        assertEquals("Dan’s phone", decks.getJSONObject(0).getString("name"))
        server.host(desk, "deck/disconnect", JSONObject().put("id", decks.getJSONObject(0).getString("id")))
        try { server.host(key, "state"); fail("taken off") } catch (e: QuizError) { assertEquals(403, e.status) }
    }
}
