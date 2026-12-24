// A multi-line text box in the desk's dark style.
import QtQuick
import QtQuick.Controls.Basic

TextArea {
    color: Theme.text
    placeholderTextColor: Theme.faint
    selectionColor: Theme.violet
    selectedTextColor: Theme.text
    wrapMode: TextEdit.Wrap
    padding: 10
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
    // TextArea has no textEdited: a key typed (or text put in) while it has the focus is the quizmaster's.
    onTextChanged: if (activeFocus) typing = true
}
