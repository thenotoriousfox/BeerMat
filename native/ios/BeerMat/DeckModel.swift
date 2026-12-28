import AVFoundation
import Foundation
import UIKit

enum DeckStage { case find, code, run }

/// Run the night: this phone hosting the quiz on the laptop, beside the Qt desk (the deck routes in server.js), as
/// DeckViewModel.kt in the Android app. Signed in to BeerMat Online, it finds the laptop through the account (venue
/// Wi-Fi often keeps devices apart): its address on this network if it answers (with a ticket for it), else the
/// relay through BeerMat Online. Without the account, on BeerMat's quiz Wi-Fi, with the code the desk shows. Then it does what the
/// desk's Next, Close and Reveal do. Clips, songs and audio play from the laptop: the phone asks the desk.
@MainActor
final class DeckModel: ObservableObject {
    @Published var stage: DeckStage = .find
    @Published var searching = false
    /// The account's laptops running a quiz, to choose from.
    @Published var laptops: [[String: Any]] = []
    @Published var address = UserDefaults.standard.string(forKey: "deck:address") ?? ""
    @Published var title = ""
    @Published var deck: DeckState?
    @Published var busy = false
    @Published var message = ""
    @Published var isError = false
    private var server: QuizServer?
    private var relay: RelayServer?
    private var key: String? = UserDefaults.standard.string(forKey: "deck:key")
    private var following: Task<Void, Never>?
    weak var online: OnlineModel?

    init() { if !address.isEmpty && key != nil { connect(address) } }

    private var name: String {
        let me = online?.profile?["displayName"] as? String ?? ""
        return me.isEmpty ? UIDevice.current.name : t("{name}’s phone", ["name": me])
    }

    func say(_ text: String, error: Bool = false) { message = text; isError = error }

    private func work(_ block: @escaping () async throws -> Void) {
        guard !busy else { return }
        busy = true; message = ""; isError = false
        Task {
            do { try await block() } catch { say(error.localizedDescription, error: true) }
            busy = false
        }
    }

    /// The first of `places` answering as a BeerMat quiz, each given two and a half seconds.
    private static func firstQuiz(_ places: [String]) async -> (String, String)? {
        await DeckFinder.find(places) { base in
                guard let s = try? QuizServer(base) else { return nil }
                return try? await withThrowingTaskGroup(of: String?.self) { group in
                    group.addTask { (try? await s.deckHello())?.str("title") }
                    group.addTask { try await Task.sleep(nanoseconds: 2_500_000_000); return nil }
                    let first = try await group.next() ?? nil
                    group.cancelAll()
                    return first
                }
            }
    }

    /// Where the laptop is: through the account when signed in; otherwise the last address and the quiz Wi-Fi.
    func search() {
        guard !searching else { return }
        searching = true; message = ""; laptops = []
        Task {
            defer { searching = false }
            if let client = online?.client, client.signedIn {
                do {
                    let open = try await client.desks().filter { $0.str("role") != "remote" }
                    if open.isEmpty { say(t("No quiz laptop is open on your account. Open BeerMat on the laptop, signed in to BeerMat Online."), error: true) }
                    else if open.count == 1 { self.open(open[0]) } else { laptops = open }
                    return
                } catch { say(error.localizedDescription, error: true) }
            }
            let found = await Self.firstQuiz(DeckFinder.candidates(saved: UserDefaults.standard.string(forKey: "deck:address")))
            if let found { connect(found.0) } else { say(t("No quiz found. Sign in to BeerMat Online (Profile) with the laptop’s account, or join the quiz Wi-Fi, or type the laptop’s address."), error: true) }
        }
    }

    /// One of the account’s laptops: its address on this network if it answers, else the relay through BeerMat Online,
    /// else its quizmaster link last (a tunnel can fail where the relay works).
    func open(_ laptop: [String: Any]) {
        laptops = []
        work {
            let addresses = laptop["addresses"] as? [String] ?? []
            guard let client = self.online?.client else { return }
            if let lan = await Self.firstQuiz(addresses)?.0 { return try await self.direct(laptop, lan, client) }
            let r: [String: Any]
            do { r = try await client.relayConnect(venueKey: laptop.str("venueKey")) } catch {
                let link = laptop.str("link")
                guard link.hasPrefix("https://") else { throw error }
                return try await self.direct(laptop, link, client)
            }
            let rs = RelayServer(base: client.baseUrl, keyId: r.str("keyId"), token: r.str("token"))
            self.relay = rs; self.server = nil; self.title = laptop.str("title")
            self.key = rs.token
            self.run()
        }
    }

    /// Signed in to the laptop at `base` with a ticket from BeerMat Online.
    private func direct(_ laptop: [String: Any], _ base: String, _ client: OnlineClient) async throws {
        let s = try QuizServer(base)
        self.server = s; self.relay = nil; self.address = s.base; self.title = laptop.str("title")
        let ticket = try await client.deckTicket(venueKey: laptop.str("venueKey"))
        self.signedIn(try await s.deckLogin(name: self.name, ticket: ticket))
    }

    /// The laptop at `address`: a ticket from BeerMat Online if this account may host there, else the desk's code.
    func connect(_ address: String) {
        work {
            let s = try QuizServer(address)
            let hello = try await s.deckHello()
            self.server = s
            UserDefaults.standard.set(s.base, forKey: "deck:address")
            self.address = s.base; self.title = hello.str("title")
            // Back to a laptop this phone already hosts: its key still works until the desk takes it off.
            if let key = self.key, UserDefaults.standard.string(forKey: "deck:keyFor") == s.base, (try? await s.host(key, "state")) != nil { return self.run() }
            var ticket: [String: Any]?
            if let client = self.online?.client, client.signedIn {
                do { ticket = try await client.deckTicket(venueKey: hello.str("venueKey")) } catch { self.say(error.localizedDescription, error: true) }
            }
            guard let ticket else { self.stage = .code; return }
            self.signedIn(try await s.deckLogin(name: self.name, ticket: ticket))
        }
    }

    func code(_ code: String) { work { guard let s = self.server else { return }; self.signedIn(try await s.deckLogin(name: self.name, code: code)) } }

    private func signedIn(_ newKey: String) {
        key = newKey; relay = nil
        UserDefaults.standard.set(newKey, forKey: "deck:key"); UserDefaults.standard.set(server?.base, forKey: "deck:keyFor")
        run()
    }

    private func run() {
        stage = .run
        following?.cancel()
        if let r = relay {
            let k = key ?? r.token
            following = Task { [weak self] in
                await self?.refresh()
                for await on in r.updates(k) where on { await self?.refresh() }
            }
        } else {
            guard let s = server, let k = key else { return }
            following = Task { [weak self] in
                await self?.refresh()
                for await on in s.updates(k) where on { await self?.refresh() }
            }
        }
    }

    private func refresh() async {
        do {
            let raw: [String: Any]
            if let r = relay {
                raw = try await r.state()
            } else {
                guard let s = server, let k = key else { return }
                raw = try await s.host(k, "state")
            }
            let d = DeckState.parse(raw)
            deck = d
            // The answer appears when the TV's drum roll ends, which nothing announces: look again until it has.
            if d.question?.revealing == true { Task { try? await Task.sleep(nanoseconds: 1_000_000_000); await self.refresh() } }
        }
        catch let e as QuizError where e.status == 401 || e.status == 403 { signedOut(t("The desk has taken this phone off. Sign in again to host."), error: true) }
        catch {}
    }

    private func signedOut(_ why: String, error: Bool) {
        following?.cancel(); key = nil; relay = nil
        UserDefaults.standard.removeObject(forKey: "deck:key"); UserDefaults.standard.removeObject(forKey: "deck:keyFor")
        stage = .find; deck = nil
        say(why, error: error)
    }

    func leave() {
        work {
            _ = try? await self.hostCommand("logout")
            self.signedOut(t("This phone no longer hosts the quiz"), error: false)
        }
    }

    /// Sends a host command through the relay or directly to the quiz server.
    @discardableResult
    private func hostCommand(_ route: String, _ body: [String: Any] = [:]) async throws -> [String: Any] {
        if let r = relay { return try await r.host(r.token, route, body) }
        guard let s = server, let k = key else { return [:] }
        return try await s.host(k, route, body)
    }

    /// One of the desk's routes; `done` is said when it works.
    private func act(_ route: String, _ body: [String: Any] = [:], _ done: String) {
        work {
            try await self.hostCommand(route, body)
            self.say(done); await self.refresh()
        }
    }

    private var current: Any { deck?.question?.id ?? NSNull() }

    // ---- as the Qt desk's Next, Back, Send, Close, Reveal, Pause (desk.py) ----
    func next() {
        guard let d = deck, d.canNext, let step = d.nextStep else { return }
        switch step {
        case "finish":
            work {
                try await self.hostCommand("settings", ["ended": true, "leaderboardVisible": true])
                if d.question != nil { try await self.hostCommand("board", ["action": "show"]) }
                self.say(t("Quiz finished: the final standings are on the TV")); await self.refresh()
            }
        case "show": act("board", ["action": "show"], t("Leaderboard on the TV"))
        case "suddenDeath": suddenDeath("start")
        case "suddenDeathSkip": suddenDeath("skip")
        case "recap": act("recap", ["action": "start"], t("The secret round’s first answer is on the TV"))
        case "recapAnswer", "recapResults": act("recap", ["action": "next"], step == "recapResults" ? t("The round’s results are on the TV") : t("Next secret answer revealed"))
        case "reveal", "revealFirst", "revealSecond":
            act("board", ["action": "next"], step == "revealFirst" ? t("The leader revealed") : step == "revealSecond" ? t("Second place revealed: the full board") : t("Next position revealed"))
        default: act("next", ["expectedQuestion": current], t("Next question opened"))
        }
    }

    func back() {
        guard let label = deck?.back else { return }
        work {
            guard let step = try await self.hostCommand("state")["back"] as? [String: Any] else { return }
            var body: [String: Any] = ["kind": step.str("kind")]
            if step.int("answers") > 0 { body["discard"] = true }
            try await self.hostCommand("back", body)
            self.say(t("Back: {step}", ["step": label.prefix(1).lowercased() + label.dropFirst()])); await self.refresh()
        }
    }

    /// Sudden Death's controls. The question the phone shows goes with each, so a second tap can't act on the next one.
    func suddenDeath(_ action: String) {
        let done: String = action == "skip" ? t("Sudden Death skipped") : action == "replace" && deck?.suddenDeath?.status == "ready" ? t("Another tie-breaker is ready") : t("Tie-breaker opened")
        act("sudden-death", ["action": action, "expectedQuestion": current], done)
    }

    func send() { if deck?.canSend == true { act("send", [:], t("Question sent to the phones")) } }
    /// VAR Check ruling: overturned gives the question's points; either way the TV shows the decision.
    /// Overrule the automatic marking: this team's points for the question in play.
    // ---- Teams and Tools (as the desk's Teams & marking and its Tools button) ----
    func setView(_ view: String) { act("settings", ["displayMode": view], t("The TV changed")) }
    func setVarCheck(_ limit: String) { act("settings", ["varCheck": limit], t("Saved")) }
    func setSwitch(_ key: String, _ on: Bool) { act("settings", [key: on], t("Saved")) }
    func spinList(_ text: String) {
        let items = text.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        if items.count < 2 { return say(t("Put at least two entries on the wheel, one per line"), error: true) }
        act("wheel", ["items": items], t("The wheel is spinning on the TV"))
    }
    func spinTeams() { act("wheel", ["kind": "weighted"], t("The wheel is spinning on the TV")) }
    func spinSaved(_ id: String) { act("wheel", ["saved": id], t("The wheel is spinning on the TV")) }
    func startTimer(minutes: String, seconds: String, label: String) {
        let total = (Int(minutes.trimmingCharacters(in: .whitespaces).isEmpty ? "0" : minutes.trimmingCharacters(in: .whitespaces)) ?? -1) * 60
            + (Int(seconds.trimmingCharacters(in: .whitespaces).isEmpty ? "0" : seconds.trimmingCharacters(in: .whitespaces)) ?? -1)
        if total < 1 { return say(t("Set the minutes and seconds first"), error: true) }
        act("timer", ["action": "start", "seconds": total, "label": label.trimmingCharacters(in: .whitespaces)], t("Countdown on the TV"))
    }
    func pauseTimer(paused: Bool) { act("timer", ["action": paused ? "resume" : "pause"], paused ? t("Countdown carries on") : t("Countdown paused")) }
    func stopTimer() { act("timer", ["action": "stop"], t("Countdown removed")) }
    func fastTrack(_ team: String?, first: Bool) {
        guard let team, !team.isEmpty else { return say(t("Choose a team first"), error: true) }
        act("fasttrack", ["team": team, "action": first ? "first" : "wheel"], first ? t("Fast Track: into first place") : t("The Fast Track wheel is spinning on the TV"))
    }
    func askOnTheFly(type: String, options: Int, seconds: Int, points: Int) {
        var body: [String: Any] = ["type": type, "seconds": seconds, "points": points]
        if type == "choice" { body["options"] = options }
        act("fly", body, t("Question on the fly: answers open"))
    }
    func setFlyAnswer(_ answer: String) { act("fly/answer", ["question": current, "answer": answer.trimmingCharacters(in: .whitespaces)], t("Answer set: teams marked")) }
    func bingoVerdict(_ call: DeckBingoCall, correct: Bool) {
        act("bingo-verdict", ["shout": call.id, "correct": correct], correct ? t("{team}: bingo!", ["team": call.name]) : t("{team}: not a bingo", ["team": call.name]))
    }
    func admitAll() { act("admit", [:], t("Everyone waiting is in")) }
    func admit(_ team: DeckTeamRef) { act("team", ["id": team.id, "action": "admit"], t("{team} is in", ["team": team.name])) }
    func photo(_ team: DeckTeamRef, approve: Bool) {
        act("team", ["id": team.id, "action": approve ? "approvePhoto" : "rejectPhoto"], approve ? t("Photo approved: it’s on the TV") : t("Photo removed"))
    }
    func adjust(_ team: DeckTeamRef?, points: String, reason: String) -> Bool {
        let why = reason.trimmingCharacters(in: .whitespaces)
        guard let team, let n = Int(points.trimmingCharacters(in: .whitespaces)), n != 0, !why.isEmpty else { say(t("Choose a team, the points and a reason"), error: true); return false }
        act("adjust", ["team": team.id, "points": n, "reason": why], t("{team}: {points} points ({reason})", ["team": team.name, "points": n > 0 ? "+\(n)" : "\(n)", "reason": why]))
        return true
    }

    /// A random number from the first number to the last on the TV's wheel (as the desk's Tools; 2–60 numbers).
    func spinNumber(from: String, to: String) {
        guard let min = Int(from.trimmingCharacters(in: .whitespaces)), let max = Int(to.trimmingCharacters(in: .whitespaces)), max > min else {
            return say(t("Type a whole number in each box, the second bigger than the first"), error: true)
        }
        if max - min >= 60 { return say(t("The wheel holds up to 60 numbers"), error: true) }
        act("wheel", ["kind": "number", "min": min, "max": max], t("The wheel is spinning on the TV: {min} to {max}", ["min": min, "max": max]))
    }
    func spotlight(_ team: DeckAnswer) { act("spotlight", ["team": team.team, "question": current], t("{team}’s answer is on the TV", ["team": team.name])) }
    func mark(_ team: DeckAnswer, _ points: Int) { act("mark", ["team": team.team, "question": current, "points": points], t("{team}: {points} points", ["team": team.name, "points": points])) }
    func ruleVar(_ check: Int, _ decision: String) { act("var", ["id": check, "decision": decision], decision == "overturned" ? t("VAR Check: overturned") : t("VAR Check: the decision stands")) }
    func close() { if deck?.canClose == true { act("close", ["expectedQuestion": current], t("Answers closed")) } }
    func pause() { if deck?.canPause == true { act("pause", ["expectedQuestion": current], t("Timer paused")) } }
    func resume() { if deck?.canResume == true { act("resume", ["expectedQuestion": current], t("Timer resumed")) } }

    /// The TV plays the drum roll and the answer appears as it ends (up to 10 s), as on the desk.
    func reveal() {
        guard let d = deck, d.canReveal, let q = d.question else { return }
        work {
            var delay = 0
            if !d.fastRehearsal, let sound = d.revealSound, let serverBase = self.server?.base,
               let url = URL(string: sound.hasPrefix("http") ? sound : serverBase + sound),
               let length = try? await AVURLAsset(url: url).load(.duration) { delay = min(10000, Int(length.seconds * 1000)) }
            try await self.hostCommand("reveal", ["question": q.id, "revealed": true, "delay": delay])
            self.say(delay > 0 ? t("Drum roll… the answer appears in {n}s", ["n": (delay + 999) / 1000]) : t("Answer revealed on the TV")); await self.refresh()
        }
    }

    func buzz(_ action: String) {
        guard let q = deck?.question else { return }
        act("buzz", ["question": q.id, "action": action, "announced": ""], action == "correct" ? t("Marked correct") : action == "wrong" ? t("Marked wrong") : t("Passed to the next buzzer"))
    }

    /// Clips, songs, bingo calls and audio play from the laptop: the desk does them.
    func desk(_ action: String, _ value: Int? = nil) {
        var body: [String: Any] = ["action": action]
        if let value { body["value"] = value }
        act("deck-command", body, t("Asked the desk"))
    }
}
