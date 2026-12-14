# Records docs/demo.mp4 + docs/demo.gif from one live 1Claw run: vhs docs/demo.tape (from the repo root).
# Then an ffmpeg pass adds the animated build-log intro and "What I learned" outro.
Output docs/demo.mp4
Output docs/demo.gif
Set Shell bash
Set FontSize 18
Set Width 1280
Set Height 720
Set Padding 28
Set Margin 24
Set MarginFill "#d79921"
Set BorderRadius 10
Set WindowBar RingsRight
Set WindowBarSize 36
Set TypingSpeed 25ms
Set Theme "Gruvbox Light"
Set WaitPattern /build \$$/

Hide
Type "export PS1='\[\e[1;33m\]build\[\e[0m\] \$ ' && clear" Enter
Show
Type "# 01 goal: report-bot hands a task to a helper agent without handing over its own keys" Enter
Type "# 02 try: a 1Claw child agent, one secret, a 10-minute expiry, then cut the leash" Enter
Sleep 1s
Type "npm run -s demo" Enter
Wait@60s
Sleep 4s
