package uk.beermat.player

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import uk.beermat.player.deck.DeckState
import uk.beermat.player.net.Parse
import uk.beermat.player.ui.suddenLines
import uk.beermat.player.ui.suddenNote
import uk.beermat.player.ui.withTolerance

/** Round-End Sudden Death on a team's phone (playing or watching) and in Run the night. */
class SuddenDeathTest {
    private fun note(json: String) = suddenNote(Parse.state(JSONObject("""{"suddenDeath": $json}""")).suddenDeath)
    private val teams = """"teams": [{"id": "a", "name": "Bears"}, {"id": "b", "name": "Owls"}]"""

    @Test fun whatATeamIsTold() {
        assertNull(suddenNote(Parse.state(JSONObject("{}")).suddenDeath))   // an older laptop, or no tie
        assertNull(note("null"))
        assertTrue(note("""{"status": "ready", "playing": true, $teams}""")!!.startsWith("You’re level for first place!"))
        assertEquals("The closest answer wins one bonus point", note("""{"status": "answering", "playing": true, $teams}"""))
        assertEquals("The joint leaders (Bears, Owls) are competing for one bonus point. Watch the TV!", note("""{"status": "answering", "playing": false, $teams}"""))
        assertEquals("Bears wins the bonus point", note("""{"status": "won", "playing": false, $teams, "winner": {"id": "a", "name": "Bears"}, "tied": []}"""))
        assertEquals("Equally close: Bears, Owls play another tie-breaker", note("""{"status": "tied", "playing": true, $teams, "winner": null, "tied": ["Bears", "Owls"]}"""))
        assertEquals("Nobody wins the point this time", note("""{"status": "none", "playing": true, $teams, "winner": null, "tied": []}"""))
    }

    @Test fun theQuestionHasItsUnitsAndItsSpectators() {
        val q = Parse.question(JSONObject("""{"id": 9, "type": "nearest", "suddenDeath": true, "unit": "metres", "answer": "330", "spectator": true, "open": false, "live": true}"""))
        assertTrue(q.spectator); assertEquals("330 metres", withTolerance(q))
        assertFalse(Parse.question(JSONObject("""{"id": 1, "type": "nearest"}""")).spectator)
    }

    @Test fun runTheNightShowsAndControlsIt() {
        val ready = DeckState.parse(JSONObject("""{"nextStep": "suddenDeath", "question": {"id": 7, "live": false}, "suddenDeath": {"enabled": true, "status": "ready", "blocking": true, "round": "Round 1", $teams,
            "pool": {"count": 1, "rounds": 2, "recommended": 4, "short": true, "unused": 1}, "eligible": [], "question": null, "next": {"id": "s1", "text": "How tall?", "answer": "330", "unit": "metres"},
            "answers": [], "winner": null, "unmarked": 0, "exhausted": false, "can": {"start": true, "replace": false, "retry": false, "skip": true}}}"""))
        assertTrue(ready.canNext)
        assertEquals(listOf("Level for first place: Bears, Owls", "Next question: How tall? (330 metres)"), suddenLines(ready.suddenDeath!!))
        val won = DeckState.parse(JSONObject("""{"question": {"id": 8, "type": "nearest", "suddenDeath": true, "unit": "metres", "answer": "330"}, "suddenDeath": {"enabled": true, "status": "won", "blocking": false, "round": "Round 1", $teams,
            "eligible": [{"id": "a", "name": "Bears", "answered": true}, {"id": "b", "name": "Owls", "answered": true}], "question": {"id": 8, "text": "How tall?", "answer": "330", "unit": "metres", "voided": false},
            "next": null, "answers": [{"team": "a", "name": "Bears", "value": "330", "distance": 0, "points": 1}, {"team": "b", "name": "Owls", "value": "300.5", "distance": 29.5, "points": 0}],
            "winner": {"id": "a", "name": "Bears"}, "can": {"start": false, "replace": true, "retry": false, "skip": false}}}"""))
        assertEquals("330 metres", won.question?.answer)
        assertEquals(listOf("Level for first place: Bears, Owls", "Bears: 330 · Spot on! · +1", "Owls: 300.5 · 29.5 away", "🏆 Bears wins the bonus point: +1 POINT"), suddenLines(won.suddenDeath!!).take(4))
        assertNull(DeckState.parse(JSONObject("{}")).suddenDeath)
    }
}
