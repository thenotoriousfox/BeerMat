import XCTest
@testable import BeerMatKit

/// Round-End Sudden Death on a team's phone (playing or watching) and in Run the night, as SuddenDeathTest.kt in the
/// Android app.
final class SuddenDeathTests: XCTestCase {
    private let teams: [[String: Any]] = [["id": "a", "name": "Bears"], ["id": "b", "name": "Owls"]]
    private func fill(_ phrase: String, _ values: [String: Any]) -> String { values.reduce(phrase) { $0.replacingOccurrences(of: "{\($1.key)}", with: "\($1.value)") } }
    private func note(_ more: [String: Any]) -> String? {
        PlayerState.parse(["suddenDeath": more.merging(["teams": teams]) { a, _ in a }]).suddenDeath.map { fill($0.note.0, $0.note.1) }
    }

    func testWhatATeamIsTold() {
        XCTAssertNil(PlayerState.parse([:]).suddenDeath)   // an older laptop, or no tie
        XCTAssertNil(PlayerState.parse(["suddenDeath": NSNull()]).suddenDeath)
        XCTAssertTrue(note(["status": "ready", "playing": true])!.hasPrefix("You’re level for first place!"))
        XCTAssertEqual(note(["status": "answering", "playing": true]), "The closest answer wins one bonus point")
        XCTAssertEqual(note(["status": "answering", "playing": false]), "The joint leaders (Bears, Owls) are competing for one bonus point. Watch the TV!")
        XCTAssertEqual(note(["status": "won", "winner": ["id": "a", "name": "Bears"]]), "Bears wins the bonus point")
        XCTAssertEqual(note(["status": "tied", "winner": NSNull(), "tied": ["Bears", "Owls"]]), "Equally close: Bears, Owls play another tie-breaker")
        XCTAssertEqual(note(["status": "none", "winner": NSNull(), "tied": []]), "Nobody wins the point this time")
    }

    func testTheQuestionHasItsUnitsAndItsSpectators() {
        let q = Question.parse(["id": 9, "type": "nearest", "unit": "metres", "answer": "330", "spectator": true])
        XCTAssertTrue(q.spectator); XCTAssertEqual(q.unit, "metres")
        XCTAssertFalse(Question.parse(["id": 1, "type": "nearest"]).spectator)
    }

    func testRunTheNightShowsAndControlsIt() {
        let ready = DeckState.parse(["nextStep": "suddenDeath", "question": ["id": 7, "live": false], "suddenDeath": ["enabled": true, "status": "ready", "blocking": true, "round": "Round 1", "teams": teams,
            "pool": ["count": 1, "recommended": 4, "short": true, "unused": 1], "eligible": [], "question": NSNull(), "next": ["id": "s1", "text": "How tall?", "answer": "330", "unit": "metres"],
            "answers": [], "winner": NSNull(), "can": ["start": true, "replace": false, "retry": false, "skip": true]]])
        XCTAssertTrue(ready.canNext); XCTAssertEqual(ready.suddenDeath?.canSkip, true)
        XCTAssertEqual(ready.suddenDeath?.lines(fill), ["Level for first place: Bears, Owls", "Next question: How tall? (330 metres)"])
        let won = DeckState.parse(["question": ["id": 8, "type": "nearest", "suddenDeath": true, "unit": "metres", "answer": "330"], "suddenDeath": ["enabled": true, "status": "won", "blocking": false, "teams": teams,
            "eligible": [["id": "a", "name": "Bears", "answered": true], ["id": "b", "name": "Owls", "answered": true]], "question": ["id": 8, "text": "How tall?", "answer": "330", "unit": "metres", "voided": false],
            "answers": [["name": "Bears", "value": "330", "distance": 0, "points": 1], ["name": "Owls", "value": "300.5", "distance": 29.5, "points": 0]],
            "winner": ["id": "a", "name": "Bears"], "can": ["replace": true]]])
        XCTAssertEqual(won.question?.answer, "330 metres"); XCTAssertEqual(won.question?.suddenDeath, true)
        XCTAssertEqual(won.suddenDeath.map { Array($0.lines(fill).prefix(4)) }, ["Level for first place: Bears, Owls", "Bears: 330 · Spot on! · +1", "Owls: 300.5 · 29.5 away", "🏆 Bears wins the bonus point: +1 POINT"])
        XCTAssertNil(DeckState.parse([:]).suddenDeath)
    }
}
