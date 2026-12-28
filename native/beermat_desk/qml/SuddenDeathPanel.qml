// Round-End Sudden Death on the Live tab: whether it's on, who's level for first place, the question and its answer, how
// close each answer was, and its controls. The server (suddenDeath in server.js) decides all of it.
import QtQuick
import QtQuick.Layouts
import Desk

Rectangle {
    id: panel
    objectName: "suddenPanel"
    required property var sudden
    readonly property string status: sudden.status || ""
    readonly property bool live: status !== "" && status !== "skipped" && status !== "over"
    readonly property var can: sudden.can || ({})
    readonly property var pool: sudden.pool || ({})
    readonly property var answers: sudden.answers || []
    function away(a) { return a.distance === 0 ? "spot on" : `${a.distance} away` }
    function full(x) { return `${x.answer}${x.unit ? " " + x.unit : ""}` }
    visible: sudden.pool !== undefined
    implicitHeight: column.implicitHeight + (live ? 24 : 0); radius: 12
    color: live ? Qt.rgba(Theme.pink.r, Theme.pink.g, Theme.pink.b, 0.1) : "transparent"
    border.color: live ? Qt.rgba(Theme.pink.r, Theme.pink.g, Theme.pink.b, 0.6) : "transparent"

    component Line: Text { Layout.fillWidth: true; wrapMode: Text.WordWrap; color: Theme.text; font.pixelSize: 14; visible: text !== "" }

    ColumnLayout {
        id: column
        anchors.left: parent.left; anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter; anchors.margins: panel.live ? 14 : 0; spacing: 6
        // Nothing to settle: one quiet line.
        Line { objectName: "suddenSetting"; color: Theme.muted; font.pixelSize: 13
               text: panel.live ? "" : panel.status === "skipped" ? "⚡ Sudden Death skipped (Back returns to it)" : panel.status === "over" ? "⚡ No longer a tie: the quiz carries on"
                   : !panel.sudden.enabled ? "⚡ Round-End Sudden Death is off for this quiz"
                   : `⚡ Round-End Sudden Death is on: ${panel.pool.unused} unused ${panel.pool.unused === 1 ? "tie-breaker" : "tie-breakers"}` + (panel.pool.short ? ` (${panel.pool.recommended} are recommended)` : "") }
        Text { visible: panel.live; text: `⚡ SUDDEN DEATH${panel.sudden.round ? " · " + panel.sudden.round : ""}`; color: Theme.pink; font.pixelSize: 13; font.weight: Font.Bold; font.letterSpacing: 2; Layout.fillWidth: true; elide: Text.ElideRight }
        Line { objectName: "suddenTeams"; font.weight: Font.DemiBold; font.pixelSize: 16
               text: !panel.live ? "" : "Level for first: " + (panel.status === "ready" ? panel.sudden.teams : panel.sudden.eligible || []).map(t => t.name + (panel.status === "answering" ? (t.answered ? " ✓" : " …") : "")).join("   ") }
        Line { objectName: "suddenWinner"; color: Theme.goldHi; font.pixelSize: 18; font.weight: Font.Bold
               text: panel.status === "won" && panel.sudden.winner ? `🏆 ${panel.sudden.winner.name} wins it: +1 point` : panel.status === "tied" ? `Equally close: ${panel.sudden.teams.map(t => t.name).join(" and ")} need another tie-breaker`
                   : panel.status === "none" ? "Nobody has won it: ask it again, use another tie-breaker, or skip" : "" }
        Line { objectName: "suddenAnswers"; text: panel.answers.map(a => `${a.name}: ${a.value} (${panel.away(a)})${a.points ? "  +1" : ""}`).join("   ·   ") }
        Line { color: Theme.muted; font.pixelSize: 13; text: panel.status === "won" ? "To correct it, mark another team right below: the point moves to them." : "" }
        Line { objectName: "suddenUnmarked"; color: Theme.gold; text: panel.sudden.unmarked ? `⚠ ${panel.sudden.unmarked} ${panel.sudden.unmarked === 1 ? "answer" : "answers"} in this round not marked yet: mark first, it could change the tie` : "" }
        Line { objectName: "suddenNext"; color: Theme.muted; text: panel.live && panel.can.start && panel.sudden.next ? `Next: ${panel.sudden.next.text} (${panel.full(panel.sudden.next)})` : "" }
        Line { objectName: "suddenExhausted"; color: Theme.gold; text: panel.live && panel.sudden.exhausted && panel.sudden.blocking ? "⚠ Every tie-breaker has been used: add more in Quizzes, or skip Sudden Death" : "" }
        Flow {
            visible: panel.live && (!!panel.can.start || !!panel.can.retry || !!panel.can.replace || !!panel.can.skip)
            Layout.fillWidth: true; spacing: 6
            DeskButton { objectName: "suddenStart"; visible: !!panel.can.start; text: panel.status === "ready" ? "Ask the tie-breaker" : "Ask another tie-breaker"; kind: "primary"; implicitHeight: 34; enabled: !desk.busy; onClicked: desk.live.suddenDeath("start") }
            DeskButton { objectName: "suddenRetry"; visible: !!panel.can.retry; text: "Ask it again"; implicitHeight: 34; enabled: !desk.busy; onClicked: desk.live.suddenDeath("retry") }
            DeskButton { objectName: "suddenReplace"; visible: !!panel.can.replace && ["ready", "answering", "won"].includes(panel.status); text: panel.status === "ready" ? "Use a different one" : "Replace this tie-breaker"
                         implicitHeight: 34; enabled: !desk.busy; onClicked: desk.live.suddenDeath("replace") }
            DeskButton { objectName: "suddenSkip"; visible: !!panel.can.skip; text: "Skip Sudden Death"; implicitHeight: 34; enabled: !desk.busy; onClicked: desk.live.suddenDeath("skip") }
        }
    }
}
