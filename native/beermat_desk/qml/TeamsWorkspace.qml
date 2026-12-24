// Teams & marking: mark the current question's answers (each one once it's locked in, or all once it's closed) (points, or a sheet item by item), correct a
// team's score with a reason, and look after teams (let in, rename, move to another phone, disable, restore). The
// server checks every value; nothing here works out a score.
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Dialogs
import QtQuick.Layouts
import Desk

RowLayout {
    id: teams
    required property var view
    readonly property var q: view.question || null
    spacing: Theme.gap

    FileDialog { id: resultsFile; title: "Save this quiz's results"; fileMode: FileDialog.SaveFile; defaultSuffix: "json"
                 nameFilters: ["BeerMat results (*.json)"]; onAccepted: desk.saveResults(selectedFile) }

    // ---- answers and marking ----
    Panel {
        id: answersPanel
        Layout.fillWidth: true; Layout.fillHeight: true
        title: view.marking && view.marking.id ? `Answers · ${view.marking.text}` : "Answers"
        headerExtra: RowLayout {
            spacing: 8
            Text {
                id: markingState
                // Left out when the question picker would otherwise run out of room.
                visible: answersPanel.width - 32 - 80 - 16 - 120 >= implicitWidth + 8
                text: !(view.marking && view.marking.id) ? "" : view.canMark ? "Closed: mark below" : "Mark answers as they lock in"
                color: view.canMark ? Theme.good : Theme.muted; font.pixelSize: 12; font.weight: Font.Bold
            }
            // Any question played so far can be marked again (paper answers, a disputed mark).
            ComboBox {
                // Narrower in a narrow window, leaving the title room.
                Layout.preferredWidth: Math.max(120, Math.min(320, answersPanel.width - 32 - 80 - 16 - (markingState.visible ? markingState.implicitWidth + 8 : 0)))
                textRole: "text"; valueRole: "value"
                model: [{value: 0, text: "The current question"}].concat((view.history || []).map(h => ({value: h.id, text: `${h.round ? h.round + " · " : ""}${h.text}`})))
                currentIndex: view.marking && view.marking.past ? Math.max(0, indexOfValue(view.marking.id)) : 0
                onActivated: desk.review(currentValue)
            }
            DeskButton { visible: view.marking && view.marking.past; text: "Show on TV"; onClicked: desk.showOnTv(view.marking.id) }
            DeskButton { visible: view.marking && view.marking.past && (view.settings || {}).displayMode === "review"; text: "Clear TV"; kind: "subtle"; onClicked: desk.showOnTv(0) }
        }
        ColumnLayout {
            anchors.fill: parent
            spacing: 8
            // What to mark by, and phones that left the quiz page while it was open (as the web desk).
            Text { objectName: "markingKey"; visible: text !== ""; text: view.markingKey || ""; color: Theme.goldHi; font.pixelSize: 13; font.weight: Font.DemiBold
                   wrapMode: Text.WordWrap; Layout.fillWidth: true }
            Text { visible: text !== ""; text: view.markingAway || ""; color: Theme.gold; font.pixelSize: 12; wrapMode: Text.WordWrap; Layout.fillWidth: true }
        ListView {
            Layout.fillWidth: true; Layout.fillHeight: true
            clip: true; spacing: 8
            model: view.answerRows || []
            delegate: Rectangle {
                id: answerCard
                required property var modelData
                // The sheet's ticks as the quizmaster sets them, saved together.
                property var sheetMarks: view.sheetItems.map((_, i) => (modelData.marks || [])[i] === 1)
                width: ListView.view.width
                height: cardColumn.implicitHeight + 24
                radius: 12
                color: modelData.points > 0 ? Qt.rgba(Theme.good.r, Theme.good.g, Theme.good.b, 0.12) : Theme.panelRaised
                border.color: modelData.points > 0 ? Qt.rgba(Theme.good.r, Theme.good.g, Theme.good.b, 0.5) : Theme.line
                ColumnLayout {
                    id: cardColumn
                    anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top; anchors.margins: 12
                    spacing: 6
                    RowLayout {
                        Layout.fillWidth: true
                        Text { text: modelData.team; color: Theme.text; font.pixelSize: 15; font.weight: Font.Bold; Layout.fillWidth: true; elide: Text.ElideRight }
                        Text { text: `${modelData.points} pts`; color: Theme.goldHi; font.family: Theme.display; font.pixelSize: 16; font.weight: Font.Bold }
                        // Once answers close: the team's answer in the TV's spotlight.
                        DeskButton { objectName: "spotlightAnswer"; visible: view.canMark && modelData.submitted; text: "📺 Show on TV"; implicitHeight: 30
                                     onClicked: desk.spotlightAnswer(view.marking.id || 0, answerCard.modelData.teamId) }
                    }
                    Text { visible: !view.isSheet; text: modelData.submitted ? (modelData.value || "(blank)") : modelData.byHand ? "(marked by hand)" : "(no answer)"
                           color: modelData.submitted ? Theme.text : Theme.muted; font.pixelSize: 15; wrapMode: Text.WordWrap; Layout.fillWidth: true }
                    Text { visible: !modelData.canMark; text: modelData.submitted ? "Marked once the game closes" : "Waiting for answers to close"; color: Theme.faint; font.pixelSize: 12 }
                    // Points for the whole answer
                    Flow {
                        visible: modelData.canMark && !view.isSheet
                        Layout.fillWidth: true
                        spacing: 6
                        SpinBox { id: points; from: -200; to: 200; value: modelData.points; editable: true }
                        DeskButton { text: "Set points"; implicitHeight: 34; onClicked: desk.mark(answerCard.modelData.teamId, points.value) }
                        DeskButton { text: `✓ Right (${view.marking ? view.marking.points : 1})`; implicitHeight: 34; onClicked: desk.mark(answerCard.modelData.teamId, view.marking.points) }
                        DeskButton { text: "✗ Wrong"; implicitHeight: 34; onClicked: desk.mark(answerCard.modelData.teamId, 0) }
                        DeskButton { text: "−1"; implicitHeight: 34; onClicked: desk.mark(answerCard.modelData.teamId, answerCard.modelData.points - 1) }
                        DeskButton { text: "+1"; implicitHeight: 34; onClicked: desk.mark(answerCard.modelData.teamId, answerCard.modelData.points + 1) }
                    }
                    // A sheet, item by item, with its key
                    Repeater {
                        model: view.isSheet ? view.sheetItems : []
                        delegate: RowLayout {
                            required property int index
                            required property string modelData
                            Layout.fillWidth: true
                            CheckBox {
                                enabled: answerCard.modelData.canMark
                                checked: answerCard.sheetMarks[index] === true
                                onToggled: { const m = answerCard.sheetMarks.slice(); m[index] = checked; answerCard.sheetMarks = m }
                                palette.windowText: Theme.text
                                Layout.fillWidth: true
                                text: `${index + 1}. ${modelData}: ${(answerCard.modelData.items || [])[index] || "(blank)"} · Key: ${(view.sheetKeys || [])[index] || "(manual)"}`
                            }
                        }
                    }
                    DeskButton {
                        visible: modelData.canMark && view.isSheet
                        text: "Save sheet marks"; implicitHeight: 34
                        onClicked: desk.markSheet(answerCard.modelData.teamId, answerCard.sheetMarks)
                    }
                }
            }
            Text { visible: parent.count === 0; anchors.centerIn: parent; width: parent.width; horizontalAlignment: Text.AlignHCenter; wrapMode: Text.WordWrap
                   text: q ? "No teams yet." : "Answers to the current question appear here."; color: Theme.muted; font.pixelSize: 13 }
        }
        }
    }

    // ---- teams ----
    ColumnLayout {
        Layout.preferredWidth: 460; Layout.maximumWidth: 460; Layout.fillHeight: true
        spacing: Theme.gap

        Panel {
            Layout.fillWidth: true; Layout.fillHeight: true
            title: "Teams"
            headerExtra: DeskButton { visible: view.waitingCount > 0; text: `Let ${view.waitingCount} in`; kind: "primary"; implicitHeight: 30; onClicked: desk.admitAll() }
            ListView {
                id: teamList
                anchors.fill: parent
                clip: true; spacing: 6
                // By count, not the list itself: the desk reloads the teams every second or so (each a new list, if
                // only for the ping times), and a new list as the model rebuilt every row, taking an open row's boxes
                // and what was being typed in them. Each row reads its team by place; a different team in that place
                // (one joined or renamed above it) empties what was typed for the last one.
                model: (view.allTeams || []).length
                property string chosen: ""
                delegate: Rectangle {
                    id: teamRow
                    required property int index
                    readonly property var modelData: (view.allTeams || [])[index] || ({id: "", name: "", score: 0, enabled: true, group: "", note: "", table: 0, photo: "", photoStatus: ""})
                    readonly property string teamId: modelData.id
                    // The saved table number fills the box when it changes, not on every reload (which would undo the arrows).
                    readonly property int savedTable: modelData.table || 0
                    onSavedTableChanged: table.value = savedTable
                    Component.onCompleted: table.value = savedTable
                    onTeamIdChanged: { newName.clear(); reason.clear(); correction.value = 0; group.typing = false; group.text = modelData.group; note.typing = false; note.text = modelData.note; table.value = savedTable }
                    readonly property bool open: teamList.chosen === modelData.id
                    width: ListView.view.width
                    height: open ? 44 + tools.implicitHeight + 12 : 44
                    radius: 10
                    color: open ? Theme.panelRaised : Qt.rgba(1, 1, 1, 0.03)
                    border.color: modelData.waiting || modelData.photoStatus === "pending" ? Theme.gold : Theme.line
                    opacity: modelData.enabled ? 1 : 0.5
                    Behavior on height { NumberAnimation { duration: 120 } }
                    clip: true
                    RowLayout {
                        x: 12; width: parent.width - 24; height: 44
                        Rectangle { width: 8; height: 8; radius: 4; color: modelData.connected ? Theme.good : Theme.bad }
                        Text { text: modelData.name; color: Theme.text; font.pixelSize: 14; font.weight: Font.DemiBold; elide: Text.ElideRight; Layout.fillWidth: true }
                        Pill { visible: modelData.waiting; text: "WAITING"; tone: Theme.gold }
                        Pill { visible: modelData.photoStatus === "pending"; text: "PHOTO"; tone: Theme.gold }
                        Pill { visible: !modelData.enabled; text: "DISABLED"; tone: Theme.bad }
                        Pill { visible: modelData.group !== ""; text: modelData.group.toUpperCase(); tone: Theme.violet }
                        Text { visible: modelData.table > 0; text: `Table ${modelData.table}`; color: Theme.muted; font.pixelSize: 12 }
                        Text { visible: modelData.rtt !== null && modelData.rtt !== undefined; text: `${modelData.rtt} ms`; font.pixelSize: 12
                               color: modelData.rtt < 500 ? Theme.good : modelData.rtt < 2000 ? Theme.gold : Theme.bad }
                        Text { text: modelData.score; color: Theme.goldHi; font.family: Theme.display; font.pixelSize: 16; font.weight: Font.Bold }
                    }
                    MouseArea { width: parent.width; height: 44; onClicked: teamList.chosen = teamRow.open ? "" : teamRow.modelData.id }
                    ColumnLayout {
                        id: tools
                        visible: teamRow.open
                        x: 12; y: 48; width: parent.width - 24
                        spacing: 6
                        RowLayout {
                            Field { id: newName; placeholderText: "New name"; Layout.fillWidth: true; maximumLength: 40 }
                            DeskButton { text: "Rename"; implicitHeight: 32; enabled: newName.text.trim().length >= 2; onClicked: desk.teamAction(teamRow.modelData.id, "rename", newName.text) }
                        }
                        RowLayout {
                            SpinBox { id: correction; from: -100; to: 100; value: 0; editable: true }
                            Field { id: reason; placeholderText: "Reason (shown in the results)"; Layout.fillWidth: true; maximumLength: 200 }
                            DeskButton { text: "Correct score"; implicitHeight: 32; enabled: correction.value !== 0 && reason.text.trim() !== ""
                                         onClicked: { desk.adjust(teamRow.modelData.id, correction.value, reason.text); correction.value = 0; reason.text = "" } }
                        }
                        // Team groups (department against department) and the room map (which table a team sits at).
                        RowLayout {
                            Field { id: group; placeholderText: "Group (e.g. Sales)"; saved: teamRow.modelData.group; Layout.fillWidth: true; maximumLength: 30 }
                            DeskButton { text: "Save group"; implicitHeight: 32; onClicked: desk.teamGroup(teamRow.modelData.id, group.text) }
                            SpinBox { id: table; from: 0; to: 500; editable: true; ToolTip.visible: hovered; ToolTip.text: "Table number (0: none)" }
                            DeskButton { text: "Save table"; implicitHeight: 32; onClicked: desk.teamTable(teamRow.modelData.id, table.value) }
                        }
                        RowLayout {
                            Field { id: note; placeholderText: "Private note (only on the desk)"; saved: teamRow.modelData.note; Layout.fillWidth: true; maximumLength: 500 }
                            DeskButton { text: "Save note"; implicitHeight: 32; onClicked: desk.teamNote(teamRow.modelData.id, note.text) }
                        }
                        RowLayout {
                            visible: teamRow.modelData.photo !== ""
                            Image { source: teamRow.modelData.photo ? desk.serverUrl + teamRow.modelData.photo : ""; sourceSize.height: 56; Layout.preferredHeight: 56; Layout.preferredWidth: 56; fillMode: Image.PreserveAspectCrop }
                            Text { text: teamRow.modelData.photoStatus === "pending" ? "Photo waiting for approval" : "Photo on the TV"; color: Theme.muted; font.pixelSize: 12; Layout.fillWidth: true }
                            DeskButton { visible: teamRow.modelData.photoStatus === "pending"; text: "Approve"; kind: "primary"; implicitHeight: 32; onClicked: desk.teamAction(teamRow.modelData.id, "approvePhoto", "") }
                            DeskButton { text: teamRow.modelData.photoStatus === "pending" ? "Reject" : "Remove"; kind: "danger"; implicitHeight: 32; onClicked: desk.teamAction(teamRow.modelData.id, "rejectPhoto", "") }
                        }
                        Flow {
                            Layout.fillWidth: true; spacing: 6
                            DeskButton { visible: teamRow.modelData.waiting; text: "Let in"; kind: "primary"; implicitHeight: 32; onClicked: desk.teamAction(teamRow.modelData.id, "admit", "") }
                            DeskButton { text: "Move to another phone"; implicitHeight: 32; onClicked: desk.teamAction(teamRow.modelData.id, "transfer", "") }
                            DeskButton { text: teamRow.modelData.enabled ? "Disable" : "Restore"; kind: teamRow.modelData.enabled ? "danger" : "quiet"; implicitHeight: 32
                                         onClicked: desk.teamAction(teamRow.modelData.id, teamRow.modelData.enabled ? "disable" : "restore", "") }
                        }
                    }
                }
                Text { visible: parent.count === 0; anchors.centerIn: parent; width: parent.width; horizontalAlignment: Text.AlignHCenter; wrapMode: Text.WordWrap
                       text: "No teams yet."; color: Theme.muted; font.pixelSize: 13 }
            }
        }

        Panel {
            id: more
            Layout.fillWidth: true; Layout.preferredHeight: 330
            property int tab: 0
            onVisibleChanged: if (visible) desk.loadResults()
            Component.onCompleted: desk.loadResults()
            ColumnLayout {
                anchors.fill: parent; spacing: 8
                // The tabs wrap onto two lines in a narrow column.
                Flow {
                    Layout.fillWidth: true; spacing: 4
                    Repeater {
                        model: ["Past quizzes", "Returning teams", "Blocked names"]
                        delegate: DeskButton { required property int index; required property string modelData
                                               text: modelData; implicitHeight: 30; kind: more.tab === index ? "primary" : "quiet"; onClicked: more.tab = index }
                    }
                }
                // Past quizzes kept on this laptop, and this quiz's full results.
                ColumnLayout {
                    visible: more.tab === 0; Layout.fillWidth: true; Layout.fillHeight: true
                    ListView {
                        id: pastQuizzes
                        Layout.fillWidth: true; Layout.fillHeight: true; clip: true; spacing: 4
                        model: desk.results.events || []
                        delegate: RowLayout {
                            required property var modelData
                            width: ListView.view.width
                            Text { text: `${new Date(modelData.finished).toLocaleDateString()} · ${modelData.title} · ${modelData.teams} teams · 🏆 ${modelData.winner}`
                                   color: Theme.text; font.pixelSize: 13; elide: Text.ElideRight; Layout.fillWidth: true }
                            Tool { text: "📊"; onClicked: desk.loadReport(modelData.event); ToolTip.visible: hovered; ToolTip.text: "How each question went" }
                            Tool { text: "✕"; onClicked: desk.deleteResult(modelData.event) }
                        }
                        Text { visible: pastQuizzes.count === 0; width: pastQuizzes.width; wrapMode: Text.WordWrap; color: Theme.faint; font.pixelSize: 13
                               text: "Results of live quizzes are kept here when each one ends (rehearsals aren't)." }
                    }
                    RowLayout {
                        spacing: 6
                        DeskButton { text: "Save this quiz's results…"; implicitHeight: 32; onClicked: resultsFile.open() }
                        DeskButton { text: "📊 This quiz so far"; implicitHeight: 32; onClicked: desk.loadReport("") }
                        DeskButton { visible: (desk.results.pending || 0) > 0; text: `Send ${desk.results.pending} to BeerMat Online`; implicitHeight: 32; onClicked: desk.syncResults() }
                    }
                }
                // Returning teams: remembered with a PIN to rejoin at a later quiz.
                ListView {
                    visible: more.tab === 1; Layout.fillWidth: true; Layout.fillHeight: true; clip: true; spacing: 4
                    model: desk.results.regulars || []
                    delegate: RowLayout {
                        required property var modelData
                        width: ListView.view.width
                        Text { text: modelData.name; color: Theme.text; font.pixelSize: 13; Layout.fillWidth: true; elide: Text.ElideRight }
                        Text { text: `PIN ${modelData.pin}`; color: Theme.goldHi; font.pixelSize: 13; font.weight: Font.Bold }
                        Tool { text: "Forget"; onClicked: desk.forgetRegular(modelData.id) }
                    }
                    Text { visible: parent.count === 0; width: parent.width; wrapMode: Text.WordWrap; color: Theme.faint; font.pixelSize: 13
                           text: "Every team that answers in a live quiz is remembered with a 4-digit PIN, so it can come back as itself next time." }
                }
                // Names teams can't use.
                ColumnLayout {
                    visible: more.tab === 2; Layout.fillWidth: true; Layout.fillHeight: true
                    Area { id: blocked; Layout.fillWidth: true; Layout.fillHeight: true; text: view.blockedWords || ""; placeholderText: "Words teams can't use in their names, one per line" }
                    DeskButton { text: "Save blocked names"; implicitHeight: 32; onClicked: desk.setBlockedWords(blocked.text) }
                }
            }
        }
    }

    // How each question went: the share of teams that scored, as a bar, and the average answer time.
    Popup {
        id: report
        objectName: "reportPopup"
        property var questions: []
        parent: Overlay.overlay
        modal: true; focus: true; padding: 20
        width: Math.min(parent.width - 80, 900); height: Math.min(parent.height - 80, 640)
        x: (parent.width - width) / 2; y: (parent.height - height) / 2
        background: Rectangle { radius: Theme.radius; color: Theme.panel; border.color: Theme.lineStrong }
        Connections { target: desk; function onReportReady(r) { report.questions = r.questions; report.open() } }
        ColumnLayout {
            anchors.fill: parent; spacing: 10
            Text { text: "How each question went"; color: Theme.text; font.family: Theme.display; font.pixelSize: 20; font.weight: Font.Bold }
            Text { text: report.questions.length ? "The bar is the share of answering teams that scored; the time is how long they took on average." : "No questions finished yet."
                   color: Theme.muted; font.pixelSize: 13; Layout.fillWidth: true; wrapMode: Text.WordWrap }
            ListView {
                Layout.fillWidth: true; Layout.fillHeight: true; clip: true; spacing: 6
                ScrollBar.vertical: ScrollBar {}
                model: report.questions
                delegate: RowLayout {
                    required property var modelData
                    required property int index
                    width: ListView.view.width; spacing: 10
                    Text { text: `${index + 1}. ${modelData.text}`; color: Theme.text; font.pixelSize: 13; elide: Text.ElideRight; Layout.preferredWidth: parent.width * 0.42 }
                    Rectangle {
                        Layout.fillWidth: true; implicitHeight: 18; radius: 9; color: Qt.rgba(1, 1, 1, 0.06)
                        Rectangle { width: parent.width * modelData.share; height: parent.height; radius: 9
                                    color: modelData.share >= 0.66 ? Theme.good : modelData.share >= 0.33 ? Theme.gold : Theme.bad }
                    }
                    Text { text: modelData.answered ? `${Math.round(modelData.share * 100)}% of ${modelData.answered}` : "no answers"; color: Theme.text; font.pixelSize: 13; Layout.preferredWidth: 90 }
                    Text { text: modelData.seconds == null ? "" : `${modelData.seconds}s`; color: Theme.muted; font.pixelSize: 13; Layout.preferredWidth: 50 }
                }
            }
            DeskButton { text: "Close"; Layout.alignment: Qt.AlignRight; onClicked: report.close() }
        }
    }
}
