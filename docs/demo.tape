# Records docs/demo.mp4 + docs/demo.gif from a real run against the live 1Claw API: vhs docs/demo.tape (from the repo root)
Output docs/demo.mp4
Output docs/demo.gif
Set Shell bash
Set FontSize 18
Set WindowBar Rings
Set Width 1280
Set Height 720
Set Padding 20
Set TypingSpeed 25ms
Set Theme "GruvboxDark"

Hide
Type "export PS1='$ ' && clear" Enter
Show

Type "# leash: a 1Claw child agent gets ONE secret for 10 minutes; when the task is done, the leash is cut" Enter
Sleep 1s
Type "npm run -s demo" Enter
Wait@60s
Sleep 5s
