import SwiftUI

/// What the big button does next: the Qt desk's words for the server's nextStep (desk.py STEP_LABELS).
func stepLabel(_ step: String?) -> String {
    switch step {
    case "reveal": return t("Reveal next position")
    case "revealFirst": return t("Reveal the leader")
    case "revealSecond": return t("Reveal second place")
    case "show": return t("Show leaderboard")
    case "recap": return t("Reveal the secret round")
    case "recapAnswer": return t("Reveal the next secret answer")
    case "recapResults": return t("Show the round’s results")
    case "finish": return t("Finish quiz & reveal leaderboard")
    case "suddenDeath": return t("Sudden Death: ask the tie-breaker")
    case "suddenDeathSkip": return t("Skip Sudden Death")
    case "round": return t("Start next round")
    case "question": return t("Start next question")
    default: return t("Quiz finished")
    }
}

/// Run the night: the quizmaster's phone hosting the quiz on the laptop (DeckModel). Small parts, so Xcode can
/// type-check each.
struct DeckView: View {
    @EnvironmentObject var deck: DeckModel
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                Text(t("Run the night")).font(Brand.display(32, .largeTitle))
                stage
                DeckMessage()
            }.padding(20)
        }
    }

    @ViewBuilder private var stage: some View {
        switch deck.stage {
        case .find: DeckFindView()
        case .code: DeckCodeView()
        case .run:
            if let d = deck.deck { DeckRunView(d: d) } else { Text(t("Connecting…")).foregroundStyle(Brand.muted) }
        }
    }
}

struct DeckMessage: View {
    @EnvironmentObject var deck: DeckModel
    var body: some View {
        if !deck.message.isEmpty {
            Text(deck.message).fontWeight(.semibold).foregroundStyle(deck.isError ? Brand.bad : Brand.goldHi).padding(.vertical, 8)
        }
    }
}

struct DeckFindView: View {
    @EnvironmentObject var deck: DeckModel
    @State private var address = ""
    var body: some View {
        Text(t("Host the quiz on the laptop from this phone: the questions, the reveals and the leaderboard. The laptop keeps the TV and the sound.")).foregroundStyle(Brand.muted)
        BigButton(title: deck.searching ? t("Looking for the quiz…") : t("Find the quiz"), enabled: !deck.searching && !deck.busy) { deck.search() }
        DeckLaptopsView()
        Text(t("Or type the laptop’s address")).foregroundStyle(Brand.muted).padding(.top, 12)
        TextField("192.168.1.20:3000", text: $address).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
            .padding(12).background(Brand.panel, in: RoundedRectangle(cornerRadius: 12))
        Button(t("Connect")) { deck.connect(address) }.buttonStyle(.bordered).disabled(address.isEmpty || deck.busy)
    }
}

/// Several of the account's laptops are running a quiz: which one.
struct DeckLaptopsView: View {
    @EnvironmentObject var deck: DeckModel
    var body: some View {
        ForEach(deck.laptops.indices, id: \.self) { i in
            let laptop: [String: Any] = deck.laptops[i]
            let label: String = "\(laptop.str("title")) · \(laptop.str("name"))"
            Button(label) { deck.open(laptop) }.buttonStyle(.bordered).disabled(deck.busy)
        }
    }
}

struct DeckCodeView: View {
    @EnvironmentObject var deck: DeckModel
    @State private var code = ""
    var body: some View {
        Text(t("Found {title}.", ["title": deck.title])).fontWeight(.bold)
        Text(t("On the laptop: Settings → Phone deck → Show a code. Type it here.")).foregroundStyle(Brand.muted)
        TextField(t("Code"), text: Binding(get: { code }, set: { code = String($0.filter(\.isNumber).prefix(6)) })).keyboardType(.numberPad)
            .font(Brand.display(28)).padding(12).background(Brand.panel, in: RoundedRectangle(cornerRadius: 12))
        BigButton(title: t("Host this quiz"), enabled: code.count == 6 && !deck.busy) { deck.code(code) }
    }
}

/// The next round's intro, to read out before starting it (the TV doesn't show it).
struct DeckRoundIntro: View {
    let round: DeckRound
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(t("Read out before {round}", ["round": round.title])).font(.footnote.bold()).foregroundStyle(Brand.goldHi)
            Text(round.intro)
        }.frame(maxWidth: .infinity, alignment: .leading).padding(14).background(Brand.panel, in: RoundedRectangle(cornerRadius: 14))
    }
}

struct DeckRunView: View {
    @EnvironmentObject var deck: DeckModel
    let d: DeckState
    @State private var confirmFinish = false
    @State private var confirmBack = false
    var body: some View {
        Text(d.title + (d.rehearsal ? " · " + t("Rehearsal") : "")).foregroundStyle(Brand.muted)
        if let q = d.question { DeckQuestionCard(d: d, q: q) }
        if let sudden = d.suddenDeath { DeckSuddenCard(sudden: sudden) }
        if let recap = d.recap { DeckRecapCard(recap: recap) }
        if let r = d.nextRound { DeckRoundIntro(round: r) }
        BigButton(title: stepLabel(d.nextStep), enabled: d.canNext && !deck.busy) { if d.nextStep == "finish" { confirmFinish = true } else { deck.next() } }
        if let back = d.back {
            Button(t("Back: {step}", ["step": back.prefix(1).lowercased() + back.dropFirst()])) { if d.backAnswers > 0 { confirmBack = true } else { deck.back() } }.disabled(deck.busy)
        }
        if !d.deskOpen { Text(t("The desk isn’t open on the laptop: clips, songs and sounds need it.")).font(.footnote).foregroundStyle(Brand.goldHi) }
        DeckTeamsPanel(d: d)
        DeckToolsPanel(d: d)
        DeckLeaderboard(teams: d.teams)
        Text(t("Marking, rounds and settings stay on the laptop’s desk.")).font(.footnote).foregroundStyle(Brand.faint).padding(.top, 8)
        Button(t("Stop hosting from this phone")) { deck.leave() }.buttonStyle(.bordered).disabled(deck.busy)
            .alert(t("Finish quiz"), isPresented: $confirmFinish) {
                Button(t("Finish quiz & reveal leaderboard")) { deck.next() }; Button(t("Cancel"), role: .cancel) {}
            } message: { Text(t("Finish this quiz and close answers and registration? You can resume it later.")) }
            .alert(t("Go back"), isPresented: $confirmBack) {
                Button(t("Go back"), role: .destructive) { deck.back() }; Button(t("Cancel"), role: .cancel) {}
            } message: { Text(t("{n} team(s) have answered; those answers are thrown away.", ["n": d.backAnswers])) }
    }
}

/// Round-End Sudden Death: who's level for first place, how close each answer was, and its controls.
struct DeckSuddenCard: View {
    let sudden: DeckSuddenDeath
    var body: some View {
        if sudden.live {
            VStack(alignment: .leading, spacing: 4) {
                Text(t("SUDDEN DEATH") + (sudden.round.isEmpty ? "" : " · " + sudden.round)).fontWeight(.bold).kerning(1.5).foregroundStyle(Brand.goldHi)
                DeckSuddenLines(lines: sudden.lines { t($0, $1) })
                DeckSuddenControls(sudden: sudden)
            }.frame(maxWidth: .infinity, alignment: .leading).padding(16).background(Brand.raised, in: RoundedRectangle(cornerRadius: 14))
        } else {
            DeckSuddenLines(lines: sudden.lines { t($0, $1) }).font(.footnote)
        }
    }
}

struct DeckSuddenLines: View {
    let lines: [String]
    var body: some View {
        ForEach(lines.indices, id: \.self) { i in
            let line: String = lines[i]
            Text(line).foregroundStyle(line.hasPrefix("⚠") || line.hasPrefix("🏆") ? Brand.goldHi : Brand.text)
        }
    }
}

struct DeckSuddenControls: View {
    @EnvironmentObject var deck: DeckModel
    let sudden: DeckSuddenDeath
    @State private var asking = ""
    private var replaces: Bool { sudden.canReplace && ["answering", "won"].contains(sudden.status) }
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if sudden.canStart { Button(sudden.status == "ready" ? t("Ask the tie-breaker") : t("Ask another tie-breaker")) { deck.suddenDeath("start") } }
            if sudden.canRetry { Button(t("Ask it again")) { deck.suddenDeath("retry") } }
            if sudden.canReplace && sudden.status == "ready" { Button(t("Use a different one")) { deck.suddenDeath("replace") } }
            if replaces { Button(t("Replace this tie-breaker")) { asking = "replace" } }
            if sudden.canSkip { Button(t("Skip Sudden Death")) { asking = "skip" } }
        }.buttonStyle(.bordered).disabled(deck.busy)
            .alert(title, isPresented: Binding(get: { !asking.isEmpty }, set: { if !$0 { asking = "" } })) {
                Button(title, role: .destructive) { [asking] in deck.suddenDeath(asking) }
                Button(t("Cancel"), role: .cancel) {}
            } message: { Text(warning) }
    }
    private var title: String { asking == "replace" ? t("Replace this tie-breaker") : t("Skip Sudden Death") }
    private var warning: String {
        asking == "replace" ? t("Replace this tie-breaker? Its answers are thrown away, and the point with them.") : t("Skip Sudden Death? Nobody wins the bonus point, and the quiz carries on.")
    }
}

/// The current question being shown on the TV during a secret round recap.
struct DeckRecapCard: View {
    let recap: DeckRecap
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text((t("SECRET ROUND") + " · " + recap.round).uppercased()).font(.footnote.bold()).foregroundStyle(Brand.gold).kerning(1.5)
            Text(t("Question {n} of {count}", ["n": recap.n, "count": recap.count])).font(.footnote).foregroundStyle(Brand.muted)
            Text(recap.text).font(Brand.display(20, .title3)).padding(.top, 2)
            Text(t("Answer: {answer}", ["answer": recap.answer])).fontWeight(.semibold).foregroundStyle(Brand.goldHi).padding(.top, 4)
        }.frame(maxWidth: .infinity, alignment: .leading).padding(16).background(Brand.panel, in: RoundedRectangle(cornerRadius: 14))
    }
}

struct DeckLeaderboard: View {
    let teams: [DeckTeam]
    var body: some View {
        Text(t("Leaderboard")).font(Brand.display(20, .headline)).padding(.top, 12)
        if teams.isEmpty { Text(t("No teams yet")).foregroundStyle(Brand.muted) }
        ForEach(Array(teams.enumerated()), id: \.offset) { _, team in
            HStack {
                Text(team.rank > 0 ? "\(team.rank)" : "–").foregroundStyle(Brand.faint).frame(width: 28, alignment: .leading)
                Text(team.name).foregroundStyle(team.connected ? Brand.text : Brand.faint)
                Spacer()
                Text(team.score.truncatingRemainder(dividingBy: 1) == 0 ? "\(Int(team.score))" : "\(team.score)").fontWeight(.bold).foregroundStyle(Brand.goldHi)
            }
        }
    }
}

struct DeckQuestionCard: View {
    @EnvironmentObject var deck: DeckModel
    let d: DeckState, q: DeckQuestion
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if !q.round.isEmpty { Text(q.round).font(.footnote).foregroundStyle(Brand.faint) }
            Text(q.text).font(Brand.display(22, .title2))
            if q.hideText && !q.revealed {
                Text(t("Read it out: the TV and phones don’t show the wording until the answer is revealed.")).fontWeight(.semibold).foregroundStyle(Brand.goldHi)
            }
            DeckStatus(d: d, q: q).id("\(q.id)-\(q.remaining)-\(q.paused)")
            DeckVarChecks(checks: d.varChecks)
            DeckControls(d: d, q: q)
            DeckRoundControls(d: d, q: q)
            DeckBingoCalls(calls: q.bingoCalls)
            if d.flyNeedsAnswer { DeckFlyAnswer().id(q.id) }
            if let m = d.marking { DeckTeamAnswers(marking: m, onePoint: q.suddenDeath) }
        }.frame(maxWidth: .infinity, alignment: .leading).padding(16).background(Brand.panel, in: RoundedRectangle(cornerRadius: 18))
    }
}

/// What each team answered, with its points; the quizmaster overrules a mark as soon as the team locks its answer in.
struct DeckTeamAnswers: View {
    let marking: DeckMarking
    var onePoint = false
    var body: some View {
        ForEach(marking.rows, id: \.team) { row in
            DeckTeamAnswer(row: row, full: marking.full, closed: marking.canMark, onePoint: onePoint)
        }
    }
}

struct DeckTeamAnswer: View {
    @EnvironmentObject var deck: DeckModel
    let row: DeckAnswer, full: Int, closed: Bool
    var onePoint = false
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(row.name).fontWeight(.bold)
                Spacer()
                Text(t("{n} pts", ["n": row.points])).foregroundStyle(row.points > 0 ? Brand.good : Brand.muted)
            }
            if row.answered { Text(row.answer.isEmpty ? "–" : row.answer) } else { Text(t(row.byHand ? "Marked by hand" : "No answer yet")).foregroundStyle(Brand.muted) }
            if row.canMark { DeckMarkButtons(row: row, full: full, onePoint: onePoint) }
            // Once answers close: the team's answer in the TV's spotlight.
            if closed && row.answered { Button(t("📺 Show on TV")) { deck.spotlight(row) }.buttonStyle(.bordered).controlSize(.small).disabled(deck.busy) }
        }.padding(12).frame(maxWidth: .infinity, alignment: .leading).background(Brand.raised, in: RoundedRectangle(cornerRadius: 12))
    }
}

struct DeckMarkButtons: View {
    @EnvironmentObject var deck: DeckModel
    let row: DeckAnswer, full: Int
    /// Sudden Death is worth its one point: right or wrong is all there is.
    var onePoint = false
    var body: some View {
        HStack(spacing: 6) {
            Button("✓ " + t("Right")) { deck.mark(row, full) }
            Button("✗ " + t("Wrong")) { deck.mark(row, 0) }
            if !onePoint {
                Button("−1") { deck.mark(row, row.points - 1) }
                Button("+1") { deck.mark(row, row.points + 1) }
            }
        }.buttonStyle(.bordered).controlSize(.small).disabled(deck.busy)
    }
}

/// Where the question is, with its countdown ticking here between the server's updates.
struct DeckStatus: View {
    let d: DeckState, q: DeckQuestion
    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { _ in
            Text(status).fontWeight(.semibold).foregroundStyle(q.open ? Brand.good : Brand.goldHi)
        }
        Text(t("{n} of {total} teams answered", ["n": d.answered, "total": q.suddenDeath ? d.suddenDeath?.teams.count ?? 0 : d.teams.count])).font(.footnote).foregroundStyle(Brand.muted)
        if !q.revealed && !q.answer.isEmpty { Text(t("Answer: {answer}", ["answer": q.answer])).font(.footnote).foregroundStyle(Brand.faint) }
    }
    @State private var seen = Date()
    private var status: String {
        if q.held { return t("Waiting to be sent to the phones") }
        if q.paused { return t("Paused") }
        if q.open { return t("Open: {s}s left", ["s": max(0, Int(((q.remaining / 1000) - Date().timeIntervalSince(seen)).rounded(.up)))]) }
        if q.revealing { return t("Drum roll…") }
        if q.revealed { return t("Answer: {answer}", ["answer": q.answer]) }
        return t("Closed")
    }
}

struct DeckControls: View {
    @EnvironmentObject var deck: DeckModel
    let d: DeckState, q: DeckQuestion
    var body: some View {
        HStack {
            if d.canSend { Button(t("Send question")) { deck.send() } }
            if d.canPause { Button(t("Pause timer")) { deck.pause() } }
            if d.canResume { Button(t("Resume timer")) { deck.resume() } }
            if d.canClose { Button(t("Close answers")) { deck.close() } }
            if d.canReveal { Button(t("Reveal answer")) { deck.reveal() } }
        }.buttonStyle(.bordered).disabled(deck.busy)
    }
}

/// The round's own controls; what plays, plays from the laptop.
struct DeckRoundControls: View {
    @EnvironmentObject var deck: DeckModel
    let d: DeckState, q: DeckQuestion
    var body: some View {
        VStack(alignment: .leading) {
            if (q.type == "clips" || q.type == "sequence") && q.clips > 0 && q.live { clips }
            if q.type == "bingo" || q.type == "musicbingo" { Button(q.type == "bingo" ? t("Call next number") : t("Next song")) { deck.desk("callNumber") }.disabled(!d.deskOpen) }
            if q.type == "musicbingo" { Button(t("Play this song again")) { deck.desk("replaySong") }.disabled(!d.deskOpen) }
            if q.type == "buzzer", let name = q.buzzing { buzzer(name) }
            if q.audio {
                HStack {
                    Button(t("Play the sound again")) { deck.desk("playAudio") }
                    Button(t("Pause or carry on")) { deck.desk("pauseAudio") }
                }.disabled(!d.deskOpen)
            }
        }.buttonStyle(.bordered).disabled(deck.busy)
    }

    private var clips: some View {
        ScrollView(.horizontal) {
            HStack {
                Button(t("Play all clips")) { deck.desk("playClips") }
                ForEach(0..<q.clips, id: \.self) { i in Button(t("Clip {n}", ["n": i + 1])) { deck.desk("playClip", i) } }
                Button(t("Stop")) { deck.desk("stopClips") }
            }
        }.disabled(!d.deskOpen)
    }

    private func buzzer(_ name: String) -> some View {
        VStack(alignment: .leading) {
            Text(t("{team} buzzed", ["team": name])).fontWeight(.bold)
            HStack {
                Button(t("Correct")) { deck.buzz("correct") }
                Button(t("Wrong")) { deck.buzz("wrong") }
                Button(t("Pass")) { deck.buzz("pass") }
            }
        }
    }
}

/// VAR Check: teams' appeals waiting for a ruling (overturned gives the question's points; the TV shows the decision).
struct DeckVarChecks: View {
    @EnvironmentObject var deck: DeckModel
    let checks: [DeckVar]
    var body: some View {
        ForEach(checks, id: \.id) { v in
            VStack(alignment: .leading, spacing: 6) {
                Text(t("📺 VAR Check: {team} answered “{answer}”", ["team": v.team, "answer": v.answer.isEmpty ? "–" : v.answer])).foregroundStyle(Brand.goldHi)
                HStack {
                    Button(t("Overturn (+{n})", ["n": v.full])) { deck.ruleVar(v.id, "overturned") }.buttonStyle(.borderedProminent)
                    Button(t("Decision stands")) { deck.ruleVar(v.id, "stands") }.buttonStyle(.bordered)
                }
            }.padding(.top, 8)
        }
    }
}

/// A random number from the first number typed to the last, spun on the TV's wheel.
struct DeckNumberWheel: View {
    @EnvironmentObject var deck: DeckModel
    @State private var from = "1"
    @State private var to = "10"
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(t("Random number")).foregroundStyle(Brand.muted)
            HStack(spacing: 12) {
                TextField(t("From"), text: $from).keyboardType(.numbersAndPunctuation).padding(12).background(Brand.raised, in: RoundedRectangle(cornerRadius: 12))
                TextField(t("To"), text: $to).keyboardType(.numbersAndPunctuation).padding(12).background(Brand.raised, in: RoundedRectangle(cornerRadius: 12))
            }
            BigButton(title: t("🎡 Spin the wheel"), enabled: !deck.busy) { deck.spinNumber(from: from, to: to) }
        }
    }
}

/// Teams' BINGO calls, checked here as on the desk.
struct DeckBingoCalls: View {
    @EnvironmentObject var deck: DeckModel
    let calls: [DeckBingoCall]
    private static let stages = ["line": "Line", "twoLines": "Two lines", "fullHouse": "Full house"]
    var body: some View {
        ForEach(calls) { call in
            Text(t("{team} called BINGO ({stage})", ["team": call.name, "stage": t(Self.stages[call.stage] ?? call.stage)])).fontWeight(.bold).foregroundStyle(Brand.goldHi)
            HStack {
                Button(t("✓ Yes, it’s a bingo")) { deck.bingoVerdict(call, correct: true) }.buttonStyle(.bordered).disabled(deck.busy)
                Button(t("✗ No")) { deck.bingoVerdict(call, correct: false) }.buttonStyle(.bordered).disabled(deck.busy)
            }
        }
    }
}

/// A question on the fly, closed with no answer yet: its answer marks the teams.
struct DeckFlyAnswer: View {
    @EnvironmentObject var deck: DeckModel
    @State private var answer = ""
    var body: some View {
        TextField(t("The answer to the question on the fly"), text: $answer).padding(12).background(Brand.raised, in: RoundedRectangle(cornerRadius: 12))
        Button(t("Set the answer and mark")) { deck.setFlyAnswer(answer) }.buttonStyle(.bordered).disabled(deck.busy || answer.trimmingCharacters(in: .whitespaces).isEmpty)
    }
}

/// A part of the deck that opens with a tap (Teams, Tools), with a count of what's waiting.
struct DeckPanel<Content: View>: View {
    let title: String
    var alert = 0
    @ViewBuilder let content: () -> Content
    @State private var open = false
    var body: some View {
        DisclosureGroup(isExpanded: $open) {
            VStack(alignment: .leading, spacing: 10) { content() }.padding(.top, 8)
        } label: {
            HStack {
                Text(title).font(.headline)
                if alert > 0 { Text("\(alert)").font(.caption.bold()).padding(.horizontal, 8).foregroundStyle(Brand.onAccent).background(Brand.gold, in: Capsule()) }
            }
        }.padding(14).background(Brand.panel, in: RoundedRectangle(cornerRadius: 14))
    }
}

/// A team to choose, from the teams in the room.
struct DeckTeamPicker: View {
    let teams: [DeckTeamRef]
    @Binding var chosen: String
    var body: some View {
        Picker(t("Team"), selection: $chosen) {
            Text(t("Choose a team")).tag("")
            ForEach(teams) { Text($0.name).tag($0.id) }
        }.pickerStyle(.menu)
    }
}

/// The waiting room, photos to approve and score corrections (the desk's Teams & marking).
struct DeckTeamsPanel: View {
    @EnvironmentObject var deck: DeckModel
    let d: DeckState
    var body: some View {
        DeckPanel(title: t("Teams"), alert: d.waiting.count + d.photos.count) {
            DeckWaiting(waiting: d.waiting)
            DeckPhotos(photos: d.photos)
            DeckAdjust(teams: d.inRoom)
        }
    }
}

struct DeckWaiting: View {
    @EnvironmentObject var deck: DeckModel
    let waiting: [DeckTeamRef]
    var body: some View {
        if !waiting.isEmpty {
            Text(t("{n} team(s) waiting to be let in", ["n": waiting.count])).foregroundStyle(Brand.muted)
            BigButton(title: t("Let everyone in"), enabled: !deck.busy) { deck.admitAll() }
            ForEach(waiting) { team in
                HStack { Text(team.name); Spacer(); Button(t("Let in")) { deck.admit(team) }.buttonStyle(.bordered).disabled(deck.busy) }
            }
        }
    }
}

struct DeckPhotos: View {
    @EnvironmentObject var deck: DeckModel
    let photos: [DeckTeamRef]
    var body: some View {
        ForEach(photos) { team in
            Text(t("{team}’s photo", ["team": team.name]))
            HStack {
                Button(t("Approve")) { deck.photo(team, approve: true) }.buttonStyle(.bordered).disabled(deck.busy)
                Button(t("Reject")) { deck.photo(team, approve: false) }.buttonStyle(.bordered).disabled(deck.busy)
            }
        }
    }
}

struct DeckAdjust: View {
    @EnvironmentObject var deck: DeckModel
    let teams: [DeckTeamRef]
    @State private var team = ""
    @State private var points = ""
    @State private var reason = ""
    var body: some View {
        Text(t("Correct a score")).fontWeight(.bold)
        DeckTeamPicker(teams: teams, chosen: $team)
        TextField(t("Points (+ or −)"), text: $points).keyboardType(.numbersAndPunctuation).padding(12).background(Brand.raised, in: RoundedRectangle(cornerRadius: 12))
        TextField(t("Reason (shown in the results)"), text: $reason).padding(12).background(Brand.raised, in: RoundedRectangle(cornerRadius: 12))
        BigButton(title: t("Correct score"), enabled: !deck.busy) {
            if deck.adjust(teams.first { $0.id == team }, points: points, reason: reason) { points = ""; reason = "" }
        }
    }
}

/// The desk's Tools button: what the TV shows, wheels, the countdown, Fast Track, a question on the fly, the room.
struct DeckToolsPanel: View {
    let d: DeckState
    var body: some View {
        DeckPanel(title: t("Tools")) {
            DeckTvView(tools: d.tools)
            Text(t("Spin the wheel")).fontWeight(.bold)
            DeckNumberWheel()
            DeckWheels(wheels: d.tools.wheels)
            Text(t("Countdown on the TV")).fontWeight(.bold)
            DeckCountdown(tools: d.tools)
            DeckFastTrack(teams: d.inRoom)
            DeckOnTheFly()
            DeckRoom(tools: d.tools)
        }
    }
}

struct DeckTvView: View {
    @EnvironmentObject var deck: DeckModel
    let tools: DeckTools
    private static let views = [("auto", "Auto: join, questions, and the leaderboard when you show it"), ("join", "How to join (QR codes)"), ("leaderboard", "Leaderboard"),
                                ("question", "Question & media"), ("wheel", "Spin the wheel"), ("winner", "Winner celebration"), ("slides", "Slides"), ("blank", "Blank screen")]
    var body: some View {
        Text(t("The TV shows")).foregroundStyle(Brand.muted)
        Picker(t("The TV shows"), selection: Binding(get: { tools.view }, set: { deck.setView($0) })) {
            ForEach(Array(Self.views.enumerated()), id: \.offset) { _, v in Text(t(v.1)).tag(v.0) }
        }.pickerStyle(.menu)
    }
}

struct DeckWheels: View {
    @EnvironmentObject var deck: DeckModel
    let wheels: [DeckWheel]
    @State private var items = ""
    var body: some View {
        Text(t("Your own list (one per line)")).foregroundStyle(Brand.muted)
        TextEditor(text: $items).frame(minHeight: 90).padding(6).background(Brand.raised, in: RoundedRectangle(cornerRadius: 12))
        Button(t("Spin on the TV")) { deck.spinList(items) }.buttonStyle(.bordered).disabled(deck.busy)
        Button(t("Teams, weighted")) { deck.spinTeams() }.buttonStyle(.bordered).disabled(deck.busy)
        ForEach(wheels) { w in
            HStack { Text(w.name); Spacer(); Button(t("Spin")) { deck.spinSaved(w.id) }.buttonStyle(.bordered).disabled(deck.busy) }
        }
    }
}

struct DeckCountdown: View {
    @EnvironmentObject var deck: DeckModel
    let tools: DeckTools
    @State private var minutes = "5"
    @State private var seconds = "0"
    @State private var label = ""
    var body: some View {
        if let timer = tools.timer { DeckCountdownRunning(timer: timer, serverTime: tools.serverTime) }
        else {
            HStack(spacing: 12) {
                TextField(t("Minutes"), text: $minutes).keyboardType(.numberPad).padding(12).background(Brand.raised, in: RoundedRectangle(cornerRadius: 12))
                TextField(t("Seconds"), text: $seconds).keyboardType(.numberPad).padding(12).background(Brand.raised, in: RoundedRectangle(cornerRadius: 12))
            }
            TextField(t("Hand in your answer sheets"), text: $label).padding(12).background(Brand.raised, in: RoundedRectangle(cornerRadius: 12))
            BigButton(title: t("Start"), enabled: !deck.busy) { deck.startTimer(minutes: minutes, seconds: seconds, label: label) }
        }
    }
}

/// A running or paused countdown: it ticks here between the laptop's updates (its clock, less the difference from this
/// phone's).
struct DeckCountdownRunning: View {
    @EnvironmentObject var deck: DeckModel
    let timer: DeckTimer, serverTime: Double
    @State private var skew: Double = 0
    var body: some View {
        TimelineView(.periodic(from: .now, by: 0.5)) { context in
            Text(text(now: context.date.timeIntervalSince1970 * 1000)).fontWeight(.bold).foregroundStyle(Brand.goldHi)
        }.onAppear { skew = serverTime > 0 ? serverTime - Date().timeIntervalSince1970 * 1000 : 0 }
        HStack {
            Button(timer.remaining != nil ? t("Resume") : t("Pause")) { deck.pauseTimer(paused: timer.remaining != nil) }.buttonStyle(.bordered).disabled(deck.busy)
            Button(t("Remove")) { deck.stopTimer() }.buttonStyle(.bordered).disabled(deck.busy)
        }
    }
    private func text(now: Double) -> String {
        let left = Int(((timer.remaining ?? (timer.endsAt - now - skew)) / 1000).rounded(.up))
        let shown = max(0, left)
        let clock = "\(shown / 60):" + String(format: "%02d", shown % 60)
        return [timer.label.isEmpty ? t("Countdown on the TV") : timer.label, clock, timer.remaining != nil ? t("Paused") : ""].filter { !$0.isEmpty }.joined(separator: " · ")
    }
}

struct DeckFastTrack: View {
    @EnvironmentObject var deck: DeckModel
    let teams: [DeckTeamRef]
    @State private var team = ""
    var body: some View {
        Text(t("Fast Track")).fontWeight(.bold)
        Text(t("A comeback, when the room has earned one: a team jumps into first place, or spins the Fast Track wheel for its prize.")).font(.footnote).foregroundStyle(Brand.muted)
        DeckTeamPicker(teams: teams, chosen: $team)
        HStack {
            Button(t("Into first place")) { deck.fastTrack(team, first: true) }.buttonStyle(.bordered).disabled(deck.busy)
            Button(t("Spin the Fast Track wheel")) { deck.fastTrack(team, first: false) }.buttonStyle(.bordered).disabled(deck.busy)
        }
    }
}

struct DeckOnTheFly: View {
    @EnvironmentObject var deck: DeckModel
    @State private var type = "choice"
    @State private var options = 4
    @State private var seconds = 30
    @State private var points = 1
    private static let types = [("choice", "Multiple choice"), ("letter", "Letter"), ("number", "Number"), ("text", "Typed answer")]
    var body: some View {
        Text(t("A question on the fly")).fontWeight(.bold)
        Text(t("Read out a question that isn’t in the quiz; set its answer once answers close.")).font(.footnote).foregroundStyle(Brand.muted)
        Picker(t("Answered with"), selection: $type) { ForEach(Array(Self.types.enumerated()), id: \.offset) { _, v in Text(t(v.1)).tag(v.0) } }.pickerStyle(.menu)
        if type == "choice" { Stepper("\(t("Options")): \(options)", value: $options, in: 2...6) }
        Stepper("\(t("Seconds")): \(seconds)", value: $seconds, in: 5...600, step: 5)
        Stepper("\(t("Points")): \(points)", value: $points, in: 0...100)
        BigButton(title: t("Ask it now"), enabled: !deck.busy) { deck.askOnTheFly(type: type, options: options, seconds: seconds, points: points) }
    }
}

struct DeckRoom: View {
    @EnvironmentObject var deck: DeckModel
    let tools: DeckTools
    private static let limits = [("round", "One per team each round"), ("night", "One per team each night"), ("any", "No limit"), ("off", "Off")]
    var body: some View {
        Text(t("The room")).fontWeight(.bold)
        ForEach(Array(DeckTools.switchList.enumerated()), id: \.offset) { _, item in
            Toggle(t(item.1), isOn: Binding(get: { tools.switches[item.0] == true }, set: { deck.setSwitch(item.0, $0) })).disabled(deck.busy)
        }
        Text(t("VAR Check (teams appeal their marking)")).foregroundStyle(Brand.muted)
        Picker(t("VAR Check (teams appeal their marking)"), selection: Binding(get: { tools.varCheck }, set: { deck.setVarCheck($0) })) {
            ForEach(Array(Self.limits.enumerated()), id: \.offset) { _, v in Text(t(v.1)).tag(v.0) }
        }.pickerStyle(.menu)
    }
}
