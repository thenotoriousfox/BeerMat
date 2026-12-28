// A one-line text field in the desk's dark style.
import QtQuick
import QtQuick.Controls.Basic

TextField {
    color: Theme.text
    placeholderTextColor: Theme.faint
    selectionColor: Theme.violet
    selectedTextColor: Theme.text
    leftPadding: 12; rightPadding: 12
    implicitHeight: 38
    background: Rectangle {
        radius: 10
        color: Qt.rgba(0, 0, 0, 0.25)
        border.color: parent.activeFocus ? Theme.gold : Theme.lineStrong
    }
    // A saved value (saved: settings.room.title …) fills the field while the quizmaster isn't typing in it. A binding on
    // text would put the saved value back over the typing each time the desk reloads its state (every second or so).
    property var saved: undefined
    property bool typing: false
    onSavedChanged: if (!typing && saved !== undefined) text = saved
    // Typed and left: what's typed stays (a Save button reads it) until the saved value next changes.
    onActiveFocusChanged: if (!activeFocus) typing = false
    Component.onCompleted: if (saved !== undefined) text = saved
    onTextEdited: typing = true
}
