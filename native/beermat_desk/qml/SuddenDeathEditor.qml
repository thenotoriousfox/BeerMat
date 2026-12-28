// The quiz editor's Round-End Sudden Death page: its switch, its answer time and its own number questions, kept apart
// from the rounds. Saved with the quiz; the quiz server checks every question.
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import Desk

ScrollView {
    id: editor
    objectName: "suddenEditor"
    required property var lib
    readonly property var pool: lib.sudden
    readonly property var questions: pool.questions || []
    contentWidth: availableWidth
    ColumnLayout {
        width: editor.availableWidth; spacing: 10
        Text { Layout.fillWidth: true; wrapMode: Text.WordWrap; color: Theme.muted; font.pixelSize: 14
               text: "When teams are level for first place at the end of a scored round, they (and only they) answer a number question: the closest wins one bonus point. These questions are kept apart from your rounds, and each is used once." }
        CheckBox {
            objectName: "suddenEnabled"; checked: !!editor.pool.enabled; Layout.fillWidth: true; onToggled: editor.lib.setSuddenEnabled(checked)
            text: "Play Sudden Death when first place is tied"
            contentItem: Text { text: parent.text; color: Theme.text; font.pixelSize: 15; wrapMode: Text.WordWrap; verticalAlignment: Text.AlignVCenter; leftPadding: parent.indicator.width + parent.spacing }
        }
        RowLayout {
            spacing: 10
            Label { text: "Seconds to answer"; color: Theme.muted }
            SpinBox { objectName: "suddenSeconds"; from: 5; to: 7200; editable: true; value: editor.pool.seconds || 30; onValueModified: editor.lib.setSuddenSeconds(value) }
        }
        Text { objectName: "suddenWarning"; visible: !!editor.pool.short; Layout.fillWidth: true; wrapMode: Text.WordWrap; color: Theme.gold; font.pixelSize: 14
               text: `⚠ ${editor.questions.length} ${editor.questions.length === 1 ? "tie-breaker" : "tie-breakers"}: ${editor.pool.recommended} are recommended (one for each of your ${editor.pool.rounds} scored ${editor.pool.rounds === 1 ? "round" : "rounds"}, and two spare). The quiz still works with fewer.` }
        Repeater {
            // By number, so a box being typed in stays while the list changes under it.
            model: editor.questions.length
            delegate: Rectangle {
                id: card
                required property int index
                readonly property var q: editor.questions[index] || ({})
                property bool preview: false
                objectName: "tieBreaker"
                Layout.fillWidth: true; implicitHeight: cardColumn.implicitHeight + 24; radius: 12; color: Theme.panelRaised; border.color: Theme.line
                ColumnLayout {
                    id: cardColumn
                    anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top; anchors.margins: 12; spacing: 6
                    RowLayout {
                        Layout.fillWidth: true; spacing: 6
                        Text { text: `Tie-breaker ${card.index + 1}`; color: Theme.gold; font.weight: Font.Bold; Layout.fillWidth: true }
                        DeskButton { text: card.preview ? "Hide preview" : "Preview"; implicitHeight: 30; onClicked: card.preview = !card.preview }
                        Tool { text: "↑"; enabled: card.index > 0; ToolTip.visible: hovered; ToolTip.text: "Move up"; onClicked: editor.lib.moveTieBreaker(card.index, -1) }
                        Tool { text: "↓"; enabled: card.index < editor.questions.length - 1; ToolTip.visible: hovered; ToolTip.text: "Move down"; onClicked: editor.lib.moveTieBreaker(card.index, 1) }
                        Tool { text: "✕"; ToolTip.visible: hovered; ToolTip.text: "Delete"; onClicked: editor.lib.deleteTieBreaker(card.index) }
                    }
                    Area { Layout.fillWidth: true; wrapMode: TextEdit.Wrap; text: card.q.text || ""; placeholderText: "The question, e.g. How tall is the Eiffel Tower?"; onEditingFinished: editor.lib.setTieBreaker(card.index, "text", text) }
                    RowLayout {
                        Layout.fillWidth: true; spacing: 8
                        Field { objectName: "tieAnswer"; Layout.preferredWidth: 160; text: card.q.answer || ""; placeholderText: "Answer: a number"; maximumLength: 23; inputMethodHints: Qt.ImhFormattedNumbersOnly
                                onEditingFinished: editor.lib.setTieBreaker(card.index, "answer", text) }
                        Field { Layout.preferredWidth: 160; text: card.q.unit || ""; placeholderText: "Units, e.g. metres"; maximumLength: 30; onEditingFinished: editor.lib.setTieBreaker(card.index, "unit", text) }
                        Field { Layout.fillWidth: true; text: card.q.answerNote || ""; placeholderText: "Note shown with the answer"; maximumLength: 300; onEditingFinished: editor.lib.setTieBreaker(card.index, "answerNote", text) }
                    }
                    Text { objectName: "tieInvalid"; visible: !!card.q.answer && !card.q.valid; Layout.fillWidth: true; wrapMode: Text.WordWrap; color: Theme.bad; font.pixelSize: 13; text: "The answer must be a plain number, such as 330: its units go in the next box" }
                    // As the TV shows it.
                    Rectangle {
                        objectName: "tiePreview"
                        visible: card.preview; Layout.fillWidth: true; Layout.preferredHeight: width * 9 / 16; Layout.maximumWidth: 640; radius: 8; color: "black"; clip: true
                        Loader { anchors.fill: parent; active: card.preview
                                 sourceComponent: TvStage { silent: true; serverUrl: desk.serverUrl
                                     tv: ({view: "question", teams: [], settings: {title: editor.lib.title}, question: {id: 1, type: "nearest", text: card.q.text || "(no question yet)", seconds: editor.pool.seconds, open: true, paused: true, remaining: editor.pool.seconds * 1000},
                                           suddenDeath: {status: "answering", question: 1, unit: card.q.unit || "", answered: 0, teams: [{id: "a", name: "Team one"}, {id: "b", name: "Team two"}]}}) } }
                    }
                }
            }
        }
        DeskButton { objectName: "addTieBreaker"; text: "Add a tie-breaker"; implicitHeight: 34; onClicked: editor.lib.addTieBreaker() }
    }
}
