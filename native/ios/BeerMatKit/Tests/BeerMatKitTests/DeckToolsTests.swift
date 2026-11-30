import XCTest
@testable import BeerMatKit

/// The desk's Tools and Teams on the phone deck: what the TV shows, the room's switches, the countdown, saved wheels,
/// the waiting room, photos to approve, BINGO calls and a question on the fly waiting for its answer. As
/// DeckIntegrationTest.kt checks them in the Android app.
final class DeckToolsTests: XCTestCase {
    func testToolsAndTeams() {
        let d = DeckState.parse([
            "settings": ["displayMode": "blank", "varCheck": "night", "waitingRoom": true, "teamPhotos": false],
            "serverTime": 1000, "timer": ["seconds": 90, "label": "Sheets in", "endsAt": 91000, "remaining": NSNull()],
            "wheels": [["id": "w1", "kind": "custom", "name": "Snacks"], ["id": "w2", "kind": "rollover", "name": "Jackpot", "prize": "£", "amount": 30]],
            "teams": [["id": "a", "name": "Owls", "enabled": true, "waiting": 0, "photo": "/media/o.jpg", "photo_status": "pending"],
                      ["id": "b", "name": "Latecomers", "enabled": true, "waiting": 1],
                      ["id": "c", "name": "Bears", "enabled": true, "waiting": 0, "photo": NSNull()],
                      ["id": "d", "name": "Phone", "enabled": true, "kind": "device"]],
            "question": ["id": 7, "type": "bingo", "open": true, "live": true, "bingo": ["shouts": [["id": 3, "name": "Owls", "status": "pending", "stage": "line"], ["id": 2, "name": "Bears", "status": "wrong"]]]],
        ])
        XCTAssertEqual([d.tools.view, d.tools.varCheck], ["blank", "night"])
        XCTAssertEqual(d.tools.switches["waitingRoom"], true); XCTAssertEqual(d.tools.switches["teamPhotos"], false)
        XCTAssertEqual(d.tools.timer, DeckTimer(seconds: 90, label: "Sheets in", endsAt: 91000, remaining: nil))
        XCTAssertEqual(d.tools.wheels.map(\.name), ["Snacks", "Jackpot · £30"])
        XCTAssertEqual(d.inRoom.map(\.name), ["Bears", "Owls"], "in the room, by name; never a test device")
        XCTAssertEqual(d.waiting, [DeckTeamRef(id: "b", name: "Latecomers")])
        XCTAssertEqual(d.photos.map(\.name), ["Owls"])
        XCTAssertEqual(d.question?.bingoCalls, [DeckBingoCall(id: 3, name: "Owls", stage: "line")], "only the calls still to check")
        XCTAssertFalse(d.flyNeedsAnswer)
    }

    func testAQuestionOnTheFlyWaitsForItsAnswer() {
        let closed = DeckState.parse(["question": ["id": 9, "type": "letter", "onTheFly": true, "open": false, "live": false]])
        XCTAssertTrue(closed.flyNeedsAnswer)
        XCTAssertFalse(DeckState.parse(["question": ["id": 9, "type": "letter", "onTheFly": true, "open": false, "live": false, "answer": "C"]]).flyNeedsAnswer)
        XCTAssertFalse(DeckState.parse(["question": ["id": 9, "type": "letter", "onTheFly": true, "open": true, "live": true]]).flyNeedsAnswer, "not while answers are open")
    }
}
