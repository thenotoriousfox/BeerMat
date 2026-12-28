// Round-End Sudden Death on the TV (as the web TV's renderSudden in web/client.js): who's level for first place, the
// number question and its clock, then the answer, how close each team was, the bonus point and the new leaderboard.
// The server sends no answers until the reveal.
import QtQuick
import QtQuick.Layouts
import Desk

Item {
    id: sudden
    objectName: "suddenView"
    required property var stage          // the TvStage: its colours, words, clock and state
    readonly property var pal: stage.pal
    // Kept while the view fades out, after the server has moved on.
    property var sd: ({})
    readonly property var latest: stage.tv.suddenDeath || null
    onLatestChanged: if (latest) sd = latest
    Component.onCompleted: if (latest) sd = latest
    readonly property var q: sd.question && stage.q && stage.q.id === sd.question ? stage.q : null
    readonly property bool shown: !!q && !!q.revealed && ["won", "tied", "none"].includes(sd.status)
    readonly property var winner: shown && sd.winner ? sd.winner : null
    readonly property real msLeft: !q ? 0 : q.paused ? q.remaining : Math.max(0, q.deadline - stage.serverNow)
    onWinnerChanged: if (winner) pointPop.restart()

    ColumnLayout {
        anchors.fill: parent; spacing: sudden.shown ? 10 : 20
        Text {
            objectName: "suddenHeading"
            Layout.alignment: Qt.AlignHCenter
            text: sudden.stage.t("SUDDEN DEATH"); color: sudden.pal.pink; font.family: Theme.display; font.weight: Font.Bold; font.letterSpacing: 6
            font.pixelSize: sudden.shown ? 84 : 130
            SequentialAnimation on opacity { running: sudden.visible && !sudden.shown; loops: Animation.Infinite; alwaysRunToEnd: true
                NumberAnimation { to: 0.7; duration: 1200; easing.type: Easing.InOutSine } NumberAnimation { to: 1; duration: 1200; easing.type: Easing.InOutSine } }
        }
        Text { visible: !sudden.shown; Layout.alignment: Qt.AlignHCenter; text: sudden.stage.t("Level for first place").toUpperCase(); color: sudden.pal.gold; font.pixelSize: 28; font.weight: Font.Bold; font.letterSpacing: 4 }
        Flow {
            id: chips
            Layout.alignment: Qt.AlignHCenter; Layout.maximumWidth: parent.width; spacing: 18
            readonly property bool crowded: (sudden.sd.teams || []).length > 6 || sudden.shown
            // As wide as its widest line, so the chips sit in the middle.
            Layout.preferredWidth: {
                let line = 0, widest = 0
                for (let i = 0; i < teamChips.count; i++) {
                    const w = teamChips.itemAt(i) ? teamChips.itemAt(i).width : 0
                    line = line && line + spacing + w <= sudden.width ? line + spacing + w : w
                    widest = Math.max(widest, line)
                }
                return Math.min(sudden.width, Math.ceil(widest) + 1)
            }
            Repeater {
                id: teamChips
                model: sudden.sd.teams || []
                delegate: Rectangle {
                    required property var modelData
                    readonly property bool won: !!sudden.winner && sudden.winner.id === modelData.id
                    readonly property color tone: won ? sudden.pal.good : sudden.pal.gold
                    objectName: "suddenTeam"
                    width: Math.min(sudden.width, chipName.implicitWidth + 56); height: chips.crowded ? 58 : 82; radius: height / 2
                    color: Qt.rgba(tone.r, tone.g, tone.b, 0.18); border.color: tone; border.width: 3
                    Text { id: chipName; anchors.centerIn: parent; width: Math.min(implicitWidth, sudden.width - 56); elide: Text.ElideRight; text: modelData.name; color: sudden.pal.text
                           font.family: Theme.display; font.pixelSize: chips.crowded ? 30 : 44; font.weight: Font.Bold }
                }
            }
        }
        Text { visible: !sudden.shown; Layout.alignment: Qt.AlignHCenter; text: sudden.stage.t("The closest answer wins one bonus point"); color: sudden.pal.goldHi; font.pixelSize: 38; font.weight: Font.DemiBold }
        Text {
            objectName: "suddenQuestion"
            readonly property bool hidden: !!sudden.q && !sudden.q.text
            Layout.fillWidth: true; Layout.fillHeight: !sudden.shown; horizontalAlignment: Text.AlignHCenter; verticalAlignment: Text.AlignVCenter; wrapMode: Text.WordWrap
            text: !sudden.q ? sudden.stage.t("Get ready…") : hidden ? "🎙  " + sudden.stage.t("Listen to the quizmaster") : sudden.q.text
            color: sudden.pal.text; font.family: Theme.display; font.weight: Font.Bold
            // Shrinks rather than run off the screen.
            fontSizeMode: sudden.shown ? Text.FixedSize : Text.Fit; minimumPixelSize: 30; font.pixelSize: sudden.shown ? (text.length > 140 ? 30 : 40) : 92
            maximumLineCount: sudden.shown ? 3 : 12; elide: Text.ElideRight
        }
        Text {
            objectName: "suddenClock"
            visible: !!sudden.q && !sudden.shown; Layout.alignment: Qt.AlignHCenter
            text: !sudden.q ? "" : sudden.q.held ? sudden.stage.t("Get ready: the question is on its way") : sudden.q.paused ? sudden.stage.t("Paused · {n}s remaining", {n: Math.ceil(sudden.q.remaining / 1000)})
                : !sudden.q.open || sudden.msLeft <= 0 ? sudden.stage.t("Answers closed") : sudden.stage.t("{n}s remaining", {n: Math.ceil(sudden.msLeft / 1000)})
            color: sudden.q && sudden.q.open && sudden.msLeft < 6000 ? sudden.pal.bad : sudden.pal.goldHi; font.family: Theme.display; font.pixelSize: 58; font.weight: Font.Bold
        }
        Text { visible: !!sudden.q && !sudden.shown; Layout.alignment: Qt.AlignHCenter; color: sudden.pal.muted; font.pixelSize: 32
               text: sudden.stage.t("{n} of {total} teams answered", {n: sudden.sd.answered || 0, total: (sudden.sd.teams || []).length}) }

        // ---- the reveal ----
        Text { objectName: "suddenAnswer"; visible: sudden.shown; Layout.fillWidth: true; horizontalAlignment: Text.AlignHCenter; elide: Text.ElideRight
               text: sudden.shown ? sudden.stage.t("Answer: {answer}", {answer: sudden.q.answer + (sudden.sd.unit ? " " + sudden.sd.unit : "")}) : ""
               color: sudden.pal.goldHi; font.family: Theme.display; font.pixelSize: 70; font.weight: Font.Bold }
        Text { visible: sudden.shown && !!sudden.q.answerNote; Layout.fillWidth: true; horizontalAlignment: Text.AlignHCenter; wrapMode: Text.WordWrap; maximumLineCount: 2; elide: Text.ElideRight
               text: sudden.shown ? sudden.q.answerNote || "" : ""; color: sudden.pal.muted; font.pixelSize: 26 }
        RowLayout {
            visible: sudden.shown; Layout.fillWidth: false; Layout.alignment: Qt.AlignHCenter; Layout.maximumWidth: parent.width; spacing: 28
            Text { objectName: "suddenResult"; Layout.maximumWidth: sudden.width - (sudden.winner ? 380 : 0); wrapMode: Text.WordWrap; horizontalAlignment: Text.AlignHCenter; color: sudden.pal.text; font.family: Theme.display; font.pixelSize: 46; font.weight: Font.Bold
                   text: !sudden.shown ? "" : sudden.winner ? sudden.stage.t("{team} wins the bonus point", {team: sudden.winner.name})
                       : (sudden.sd.tied || []).length ? sudden.stage.t("Equally close: {teams} play another tie-breaker", {teams: sudden.sd.tied.join(", ")}) : sudden.stage.t("Nobody wins the point this time") }
            Rectangle {
                id: point; objectName: "suddenPoint"
                visible: !!sudden.winner; implicitWidth: pointText.implicitWidth + 56; implicitHeight: 78; radius: 39; color: sudden.pal.good
                Text { id: pointText; anchors.centerIn: parent; text: sudden.stage.t("+1 POINT"); color: "#06291b"; font.family: Theme.display; font.pixelSize: 46; font.weight: Font.Bold }
                // The spotlight on the winner covers the first few seconds; the point keeps a gentle beat after it.
                SequentialAnimation { id: pointPop; loops: 8
                    NumberAnimation { target: point; property: "scale"; to: 1.18; duration: 350; easing.type: Easing.OutBack } NumberAnimation { target: point; property: "scale"; to: 1; duration: 650; easing.type: Easing.InOutSine } }
            }
        }
        RowLayout {
            visible: sudden.shown; Layout.fillWidth: true; Layout.fillHeight: true; Layout.topMargin: 10; spacing: 40
            // Every answer, closest first, and the leaderboard with the point on it.
            Repeater {
                model: [{title: "", board: false}, {title: "Leaderboard", board: true}]
                delegate: ColumnLayout {
                    id: list
                    required property var modelData
                    readonly property var rows: !sudden.shown ? [] : modelData.board ? sudden.stage.teams.map(t => ({name: `${t.rank}. ${t.name}`, detail: "", value: t.score === null ? "" : sudden.stage.t(t.score === 1 ? "1 point" : "{n} points", {n: t.score}), top: t.rank === 1}))
                        : (sudden.sd.answers || []).map(a => ({name: a.name, detail: a.answer, value: a.distance === 0 ? sudden.stage.t("Spot on!") : sudden.stage.t("{n} away", {n: a.distance}), top: !!sudden.winner && sudden.winner.id === a.team}))
                    objectName: modelData.board ? "suddenBoard" : "suddenAnswers"
                    visible: rows.length > 0
                    Layout.fillWidth: true; Layout.preferredWidth: 1; Layout.alignment: Qt.AlignTop; spacing: 8
                    Repeater {
                        model: list.rows.slice(0, 5)
                        delegate: Rectangle {
                            required property var modelData
                            Layout.fillWidth: true; implicitHeight: 62; radius: 16
                            readonly property color tone: list.modelData.board ? sudden.pal.gold : sudden.pal.good
                            color: modelData.top ? Qt.rgba(tone.r, tone.g, tone.b, 0.22) : Qt.rgba(1, 1, 1, 0.06); border.color: modelData.top ? tone : sudden.pal.line
                            RowLayout {
                                anchors.fill: parent; anchors.leftMargin: 24; anchors.rightMargin: 24; spacing: 20
                                Text { text: modelData.name; color: sudden.pal.text; font.pixelSize: 32; font.weight: Font.DemiBold; elide: Text.ElideRight; Layout.fillWidth: true }
                                Text { text: modelData.detail; color: sudden.pal.text; font.pixelSize: 32; font.weight: Font.Bold }
                                Text { text: modelData.value; color: sudden.pal.goldHi; font.family: Theme.display; font.pixelSize: 32; font.weight: Font.Bold }
                            }
                        }
                    }
                }
            }
        }
    }
}
