import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// The question in play, as the phone deck needs it (the host view of server.js's publicQuestion).
public struct DeckQuestion: Equatable {
    public let id: Int, text: String, type: String, round: String
    public let open: Bool, live: Bool, held: Bool, paused: Bool, revealed: Bool, revealing: Bool
    public let remaining: Double, answer: String, clips: Int, audio: Bool, buzzing: String?
    /// Wording only the desk shows until the reveal (hideText): the quizmaster reads it out.
    public var hideText = false
    /// A question asked on the fly (the Tools): its answer is set once answers close.
    public var onTheFly = false
    /// A Sudden Death tie-breaker: only the teams level for first answer it, for one point.
    public var suddenDeath = false
    /// Teams' BINGO calls waiting to be checked.
    public var bingoCalls: [DeckBingoCall] = []
}

/// A team's BINGO call waiting for the quizmaster: its stage (line, two lines, full house).
public struct DeckBingoCall: Equatable, Identifiable {
    public let id: Int, name: String, stage: String
}

/// A team as the Teams and Tools need it: to choose, let in, or approve its photo.
public struct DeckTeamRef: Equatable, Identifiable, Hashable {
    public let id: String, name: String
}

/// A countdown on the TV: running to `endsAt` (the laptop's clock), or paused with `remaining` left.
public struct DeckTimer: Equatable {
    public let seconds: Int, label: String, endsAt: Double, remaining: Double?
}

/// A saved wheel (a list, random numbers or a rollover jackpot).
public struct DeckWheel: Equatable, Identifiable {
    public let id: String, name: String
}

/// The desk's Tools as the phone shows them: what the TV shows, the room's switches, the VAR Check limit, the countdown
/// and the saved wheels.
public struct DeckTools: Equatable {
    public var view = "auto", varCheck = "round", switches: [String: Bool] = [:]
    public var timer: DeckTimer?, wheels: [DeckWheel] = [], serverTime: Double = 0
    public init() {}
    /// The room's switches, as the desk's Tools (ToolsPopup.qml).
    public static let switchList: [(String, String)] = [
        ("registrationOpen", "Teams can join"), ("leaderboardVisible", "Scores visible on the TV and phones"), ("showScores", "Show points (not only positions)"),
        ("scrambleKeypads", "Scramble keypads (from the next question)"), ("waitingRoom", "Waiting room: let teams in by hand"), ("teamPhotos", "Team photos"),
        ("bingoPhrases", "Bingo calls on the TV"), ("bingoVoice", "Spoken bingo caller"), ("bingoBoard", "Bingo board on the TV"),
        ("sendQuestion", "Send Question: phones get each question when you send it"), ("fixedSix", "Multiple choice: phones always show A–F"),
        ("askTable", "Teams give their table number when they join"), ("groupBoard", "Team groups on the TV’s leaderboard"), ("slidesAuto", "Play slides after each round")]
    public static func == (a: DeckTools, b: DeckTools) -> Bool { a.view == b.view && a.varCheck == b.varCheck && a.switches == b.switches && a.timer == b.timer && a.wheels == b.wheels }
}

public struct DeckTeam: Equatable {
    public let name: String, score: Double, rank: Int, connected: Bool
}

/// A team's VAR Check waiting for a ruling: its answer and the question's full points (what Overturn gives).
public struct DeckVar: Equatable {
    public let id: Int, team: String, answer: String, full: Int
}

/// What a team answered to the question in play, its points, and whether its mark can be changed yet: as soon as the
/// team locks its answer in (server.js deckAnswers).
public struct DeckAnswer: Equatable {
    public let team: String, name: String, answer: String, points: Int, canMark: Bool
    /// Whether the team has answered yet (every team is listed), and a mark the quizmaster gave without one.
    public var answered = true, byHand = false
}

/// Every team's answer to the question in play: `full` is the question's points (Right); every mark can be changed
/// once answers close (`canMark`).
public struct DeckMarking: Equatable {
    public let question: Int, full: Int, canMark: Bool, rows: [DeckAnswer]
}

/// A team's answer to a Sudden Death tie-breaker, closest first, how far out it was, and the bonus point.
public struct DeckSuddenAnswer: Equatable {
    public let name: String, value: String, distance: String, points: Int
}

/// Round-End Sudden Death as the quizmaster sees it (server.js deskSuddenDeath): who's level for first place, the
/// tie-breaker and its answers, and what can be done. The server decides all of it.
public struct DeckSuddenDeath: Equatable {
    public let enabled: Bool, status: String, blocking: Bool, round: String
    /// The teams playing it (before it starts, the ones level for first), and which of them have answered.
    public let teams: [String], answered: Set<String>, stillTied: [String]
    public let hasQuestion: Bool, next: String?, answers: [DeckSuddenAnswer], winner: String?
    public let unmarked: Int, unused: Int, count: Int, recommended: Int, short: Bool, exhausted: Bool
    public let canStart: Bool, canReplace: Bool, canRetry: Bool, canSkip: Bool
    public var live: Bool { !["", "skipped", "over"].contains(status) }

    static func parse(_ o: [String: Any]) -> DeckSuddenDeath {
        func list(_ key: String) -> [[String: Any]] { o[key] as? [[String: Any]] ?? [] }
        let status = o.str("status"), pool = o["pool"] as? [String: Any] ?? [:], can = o["can"] as? [String: Any] ?? [:]
        let playing = list(status == "ready" ? "teams" : "eligible"), question = o["question"] as? [String: Any]
        let next = (o["next"] as? [String: Any]).map { n -> String in
            let unit = n.str("unit")
            return "\(n.str("text")) (\(n.str("answer"))\(unit.isEmpty ? "" : " " + unit))"
        }
        let answers = list("answers").map { a -> DeckSuddenAnswer in
            let away = a.num("distance") ?? 0
            return DeckSuddenAnswer(name: a.str("name"), value: a.str("value"), distance: away == away.rounded() && abs(away) < 1e15 ? String(Int(away)) : String(away), points: a.int("points"))
        }
        return DeckSuddenDeath(enabled: o.bool("enabled"), status: status, blocking: o.bool("blocking"), round: o.str("round"),
                               teams: playing.map { $0.str("name") }, answered: Set(playing.filter { $0.bool("answered") }.map { $0.str("name") }), stillTied: list("teams").map { $0.str("name") },
                               hasQuestion: question.map { !$0.bool("voided") } ?? false, next: next, answers: answers, winner: (o["winner"] as? [String: Any])?.str("name"),
                               unmarked: o.int("unmarked"), unused: pool.int("unused"), count: pool.int("count"), recommended: pool.int("recommended"), short: pool.bool("short"), exhausted: o.bool("exhausted"),
                               canStart: can.bool("start"), canReplace: can.bool("replace"), canRetry: can.bool("retry"), canSkip: can.bool("skip"))
    }

    /// What the card says, line by line (web/app.js renderSuddenDeath), in the words `t` gives for the English phrases.
    public func lines(_ t: (String, [String: Any]) -> String) -> [String] {
        guard live else {
            let state: String
            switch status {
            case "skipped": state = t("Sudden Death skipped", [:])
            case "over": state = t("No longer a tie: the quiz carries on", [:])
            default: state = enabled ? t("Sudden Death is on: {n} unused tie-breakers", ["n": unused]) : t("Sudden Death is off for this quiz", [:])
            }
            return enabled && short ? [state, "⚠ " + t("{n} tie-breakers is fewer than the {m} recommended (one a scored round, and two spare)", ["n": count, "m": recommended])] : [state]
        }
        let level = teams.map { $0 + (status == "answering" && answered.contains($0) ? " ✓" : "") }.joined(separator: ", ")
        var out = [t("Level for first place", [:]) + ": " + level]
        if hasQuestion {
            for a in answers {
                let away = a.distance == "0" ? t("Spot on!", [:]) : t("{n} away", ["n": a.distance])
                out.append("\(a.name): \(a.value) · \(away)\(a.points > 0 ? " · +1" : "")")
            }
        }
        if status == "won", let winner {
            out.append("🏆 " + t("{team} wins the bonus point", ["team": winner]) + ": " + t("+1 POINT", [:]))
            out.append(t("Marked wrong? Give a team the point under its answer: it moves from the other team.", [:]))
        }
        if status == "tied" { out.append(t("Equally close: {teams} play another tie-breaker", ["teams": stillTied.joined(separator: ", ")])) }
        if status == "none" { out.append(t("Nobody has won it: ask again, use another tie-breaker, or skip.", [:])) }
        if unmarked > 0 { out.append("⚠ " + t("{n} answers in this round haven’t been marked yet: mark them first, they could change the tie.", ["n": unmarked])) }
        if canStart, let next { out.append(t("Next question: {question}", ["question": next])) }
        if exhausted && blocking { out.append("⚠ " + t("No unused tie-breakers left: add more in Quizzes, or skip Sudden Death.", [:])) }
        return out
    }
}

/// The current recap question being shown on the TV after a secret round.
public struct DeckRecap: Equatable {
    public let round: String, n: Int, count: Int, text: String, answer: String
}

/// The quiz as the phone deck (Run the night) shows it, from /api/host/state: what the big button does next (the
/// server's nextStep, as the Qt desk's Next), the question and what can be done with it (desk.py's canSend, canClose…),
/// and the teams. As DeckState.kt in the Android app.
/// A round about to start and how it works, as the quizmaster wrote it.
public struct DeckRound: Equatable {
    public let title: String, intro: String
}

public struct DeckState: Equatable {
    public let title: String, nextStep: String?, question: DeckQuestion?, teams: [DeckTeam], answered: Int
    public let back: String?, backAnswers: Int, deskOpen: Bool, revealSound: String?, fastRehearsal: Bool, rehearsal: Bool
    public var varChecks: [DeckVar] = []
    /// The next round's intro, for the quizmaster to read out before starting it (server.js nextRound).
    public var nextRound: DeckRound?
    /// What each team answered, to overrule the automatic marking.
    public var marking: DeckMarking?
    /// The current question being shown on the TV during a secret round recap (server.js recapState).
    public var recap: DeckRecap?
    /// Teams in the room, teams in the waiting room, and photos waiting for approval.
    public var inRoom: [DeckTeamRef] = [], waiting: [DeckTeamRef] = [], photos: [DeckTeamRef] = []
    public var tools = DeckTools()
    public var suddenDeath: DeckSuddenDeath?
    /// A question on the fly, closed with no answer yet: its answer marks the teams.
    public var flyNeedsAnswer: Bool { question.map { $0.onTheFly && !$0.open && !$0.live && $0.answer.isEmpty } ?? false }

    public var canNext: Bool { nextStep != nil && question?.live != true }
    public var canSend: Bool { question.map { $0.held && $0.live } ?? false }
    public var canClose: Bool { question.map { ($0.open || $0.live) && !$0.revealed } ?? false }
    public var canReveal: Bool { question.map { !$0.open && !$0.live && !$0.revealed && !$0.revealing } ?? false }
    public var canPause: Bool { question.map { $0.open && !$0.paused } ?? false }
    public var canResume: Bool { question.map { $0.paused && !$0.held } ?? false }

    /// The answer to read: an answer sheet's lines (a music round's artist and title) when it has no single answer, and
    /// its note after it (a first letter's whole answer: "S · Scoville").
    static func answerText(_ o: [String: Any]) -> String {
        let answer = o.str("answer"), items = o.strings("items")
        let unit = o.str("unit")
        let main = !answer.isEmpty && !unit.isEmpty ? "\(answer) \(unit)" : !answer.isEmpty ? withTolerance(answer, o.num("tolerance") ?? 0, percent: o.bool("tolerancePercent"))
            : o.strings("itemAnswers").enumerated().compactMap { i, a in a.isEmpty ? nil : i < items.count && !items[i].isEmpty ? "\(items[i]): \(a)" : a }.joined(separator: " · ")
        return [main, o.str("answerNote")].filter { !$0.isEmpty }.joined(separator: " · ")
    }

    public static func parse(_ s: [String: Any]) -> DeckState {
        let q = (s["question"] as? [String: Any]).map { o -> DeckQuestion in
            let media = o.str("media")
            var q = DeckQuestion(id: o.int("id"), text: o.str("text"), type: o.str("type"), round: o.str("round"),
                                open: o.bool("open"), live: o.bool("live"), held: o.bool("held"), paused: o.bool("paused"), revealed: o.bool("revealed"), revealing: o.bool("revealing"),
                                remaining: o.num("remaining") ?? 0, answer: answerText(o), clips: (o["clips"] as? [Any])?.count ?? 0,
                                audio: [".mp3", ".ogg", ".wav", ".mp4", ".webm"].contains { media.lowercased().hasSuffix($0) } || !((o["clip"] as? [String: Any])?.str("spotify") ?? "").isEmpty,
                                buzzing: ((o["buzz"] as? [String: Any])?["active"] as? [String: Any])?.str("name"))
            q.hideText = o.bool("hideText")
            q.onTheFly = o.bool("onTheFly")
            q.suddenDeath = o.bool("suddenDeath")
            q.bingoCalls = (((o["bingo"] as? [String: Any])?["shouts"] as? [[String: Any]]) ?? []).filter { $0.str("status") == "pending" }
                .map { DeckBingoCall(id: $0.int("id"), name: $0.str("name"), stage: $0.str("stage")) }
            return q
        }
        let everyone = (s["teams"] as? [[String: Any]] ?? []).filter { $0.bool("enabled", true) && $0.str("kind") != "device" }
        let ref = { (t: [String: Any]) in DeckTeamRef(id: t.str("id"), name: t.str("name")) }
        let teams = everyone.filter { !$0.bool("waiting") }
            .map { DeckTeam(name: $0.str("name"), score: $0.num("score") ?? 0, rank: $0.int("rank"), connected: $0.bool("connected")) }
            .sorted { ($0.rank > 0 ? $0.rank : 999, $0.name.lowercased()) < ($1.rank > 0 ? $1.rank : 999, $1.name.lowercased()) }
        let back = s["back"] as? [String: Any], rehearsal = (s["rehearsal"] as? [String: Any])?["options"] as? [String: Any]
        let title = (s["settings"] as? [String: Any])?.str("title") ?? ""
        let step = s.str("nextStep")
        var state = DeckState(title: title.isEmpty ? "BeerMat" : title, nextStep: step.isEmpty ? nil : step, question: q, teams: teams,
                         answered: (s["answers"] as? [Any])?.count ?? 0, back: back.map { $0.str("label") }.flatMap { $0.isEmpty ? nil : $0 }, backAnswers: back?.int("answers") ?? 0,
                         deskOpen: s.bool("deskConnected"), revealSound: (((s["sounds"] as? [String: Any])?["slots"] as? [String: Any])?.str("reveal")).flatMap { $0.isEmpty ? nil : $0 },
                         fastRehearsal: rehearsal?.str("speed") == "fast", rehearsal: rehearsal != nil)
        state.varChecks = (s["varChecks"] as? [[String: Any]] ?? []).map { DeckVar(id: $0.int("id"), team: $0.str("name"), answer: $0.str("answer"), full: number($0["full"]).map { Int($0) } ?? 1) }
        state.nextRound = (s["nextRound"] as? [String: Any]).map { DeckRound(title: $0.str("title"), intro: $0.str("intro")) }.flatMap { $0.intro.isEmpty ? nil : $0 }
        state.marking = (s["deckAnswers"] as? [String: Any]).map { m in
            DeckMarking(question: m.int("question"), full: number(m["full"]).map { Int($0) } ?? 1, canMark: m.bool("canMark"),
                        rows: (m["rows"] as? [[String: Any]] ?? []).map { DeckAnswer(team: $0.str("team"), name: $0.str("name"), answer: $0.str("answer"), points: $0.int("points"),
                                                                              canMark: $0["canMark"] == nil ? m.bool("canMark") : $0.bool("canMark"),
                                                                              answered: $0.bool("answered", true), byHand: $0.bool("byHand")) })
        }.flatMap { $0.question == q?.id ? $0 : nil }
        state.recap = (s["recap"] as? [String: Any]).flatMap { r in
            guard r.bool("active"), let rq = r["question"] as? [String: Any] else { return nil }
            return DeckRecap(round: r.str("round"), n: r.int("shown") + 1, count: r.int("count"),
                             text: rq.str("text"), answer: answerText(rq))
        }
        state.inRoom = everyone.filter { !$0.bool("waiting") }.map(ref).sorted { $0.name.lowercased() < $1.name.lowercased() }
        state.waiting = everyone.filter { $0.bool("waiting") }.map(ref)
        state.photos = everyone.filter { !$0.str("photo").isEmpty && $0.str("photo_status") == "pending" }.map(ref)
        let settings = s["settings"] as? [String: Any] ?? [:]
        if !settings.bool("ended") { state.suddenDeath = (s["suddenDeath"] as? [String: Any]).map(DeckSuddenDeath.parse) }
        var tools = DeckTools()
        tools.view = settings.str("displayMode", "auto"); tools.varCheck = settings.str("varCheck", "round")
        tools.switches = Dictionary(uniqueKeysWithValues: DeckTools.switchList.map { ($0.0, settings.bool($0.0)) })
        tools.timer = (s["timer"] as? [String: Any]).map { DeckTimer(seconds: $0.int("seconds"), label: $0.str("label"), endsAt: $0.num("endsAt") ?? 0, remaining: $0.num("remaining")) }
        tools.wheels = (s["wheels"] as? [[String: Any]] ?? []).map { w in
            DeckWheel(id: w.str("id"), name: w.str("kind") == "rollover" ? "\(w.str("name")) · \(w.str("prize"))\(w.num("amount").map { String(Int($0)) } ?? "")" : w.str("name"))
        }
        tools.serverTime = s.num("serverTime") ?? 0
        state.tools = tools
        return state
    }
}

/// Where the quiz laptop is, for a phone about to host it without the account (as TvFinder.kt in the Android app): the
/// last address that worked and BeerMat's hotspot. Signed in to BeerMat Online, the phone finds it through the account
/// instead (OnlineClient.desks): venue Wi-Fi often keeps devices apart, so searching its network finds nothing.
public enum DeckFinder {
    public static let hotspot = "10.42.0.1", deskPort = 3000

    public static func candidates(saved: String?) -> [String] {
        let list = [saved, hotspot, "\(hotspot):\(deskPort)"].compactMap { $0 }.filter { !$0.isEmpty }.compactMap { try? QuizServer.normalise($0) }
        var seen = Set<String>()
        return list.filter { seen.insert($0).inserted }
    }

    /// The first place that answers as a BeerMat quiz, in order, a batch at a time.
    public static func find(_ places: [String], batch: Int = 48, probe: @escaping @Sendable (String) async -> String?) async -> (String, String)? {
        var start = 0
        while start < places.count {
            let chunk = Array(places[start..<min(start + batch, places.count)])
            let found = await withTaskGroup(of: (Int, String, String)?.self) { group -> (String, String)? in
                for (i, base) in chunk.enumerated() { group.addTask { await probe(base).map { (i, base, $0) } } }
                var hits: [(Int, String, String)] = []
                for await hit in group { if let hit { hits.append(hit) } }
                return hits.min { $0.0 < $1.0 }.map { ($0.1, $0.2) }
            }
            if let found { return found }
            start += batch
        }
        return nil
    }
}

extension QuizServer {
    /// The laptop's quiz, for a phone about to host it: its title and the laptop's venue key (for a ticket).
    public func deckHello() async throws -> [String: Any] {
        let o = try await request("GET", "/api/deck/hello")
        guard o.str("app") == "BeerMat" else { throw QuizError(message: "That address isn’t a BeerMat quiz.", status: 0) }
        return o
    }

    /// Signs this phone in as a host, with a ticket from BeerMat Online or the desk's code. Returns its key.
    public func deckLogin(name: String, ticket: [String: Any]? = nil, code: String? = nil) async throws -> String {
        var body: [String: Any] = ["name": name]
        if let ticket { body["ticket"] = ticket }
        if let code { body["code"] = code }
        return try await request("POST", "/api/deck/login", body).str("key")
    }

    /// One of the desk's own routes (/api/host/<route>), as the host.
    @discardableResult
    public func host(_ key: String, _ route: String, _ body: [String: Any] = [:]) async throws -> [String: Any] {
        try await request("POST", "/api/host/" + route, body, key)
    }
}
