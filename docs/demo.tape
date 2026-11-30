# Records docs/demo.gif from a real run against the live 1Claw API: vhs docs/demo.tape
Output docs/demo.gif
Set Shell "bash"
Set FontSize 16
Set Width 1180
Set Height 560
Set Padding 22
Set TypingSpeed 40ms
Set Theme "Catppuccin Mocha"

Hide
Type "export PS1='$ ' && clear" Enter
Sleep 500ms
Show

Type "# a child agent gets ONE secret for 10 minutes; when the task is done, the leash is cut" Enter
Sleep 800ms
Type "npm run -s demo" Enter
Sleep 16s
