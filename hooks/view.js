// What h2h draws. Nothing here can reach the network or your files: it only gets the state and the actions.
const YOU = 'suggestion' // blue in the default themes
const THEM = 'warning' // amber

export function band(ui, S, act) {
  const { Box, Text, Button } = ui
  const friend = S.friend
  return Box({
    flexDirection: 'column',
    borderStyle: 'round',
    borderColor: THEM,
    paddingX: 1,
    children: [
      Text({ bold: true, children: [friend ? `★ ${friend} is waiting too.` : 'Talk to another human while the machine does the work?'] }),
      Text({ dimColor: true, children: [friend ? 'You starred each other. Pick this, or type /h2h hello' : 'h2h will look for someone who is waiting too. Pick this, or type /h2h hello'] }),
      Box({
        flexDirection: 'row',
        columnGap: 2,
        children: [
          Button({ key: 'hello', label: friend ? 'Talk again' : 'Say hello', variant: 'primary', onPress: act.hello }),
          Button({ key: 'skip', label: 'Not now', onPress: act.skip }),
        ],
      }),
    ],
  })
}

export function pane(ui, S, act) {
  const { Box, Text, Button, Input } = ui
  const line = (text, props = {}) => Text({ wrap: 'wrap', ...props, children: [text] })
  const dim = (text) => line(text, { dimColor: true })
  const row = (...children) => Box({ flexDirection: 'row', columnGap: 2, flexWrap: 'wrap', children: children.filter(Boolean) })
  const stack = (...children) => Box({ flexDirection: 'column', rowGap: 1, children: children.filter(Boolean) })
  const group = (...children) => Box({ flexDirection: 'column', children: children.filter(Boolean) })
  const card = (text) => Box({ borderStyle: 'round', paddingX: 1, children: [line(text, { bold: true })] })
  const profile = (name, color, p) =>
    group(line(name, { color, bold: true }), line(p.stack.join(', ') || 'Stack hidden'), line(p.place || 'Somewhere on Earth'))
  const needs = S.needsYou && line('Claude is waiting for your approval.', { color: 'error', bold: true })

  if (S.stage === 'setup')
    return stack(
      line('Choose what another human sees about you. This is all they ever get.'),
      group(
        Input({ key: 'stack', label: 'Stack', placeholder: 'TypeScript, React', value: S.seed.stack, submitLabel: 'ok', onInput: act.formStack, onSubmit: act.formStack }),
        dim('Up to three well-known technologies. Anything else is dropped.'),
      ),
      group(
        Input({ key: 'place', label: 'Place', placeholder: 'Switzerland', value: S.seed.place, submitLabel: 'ok', onInput: act.formPlace, onSubmit: act.formPlace }),
        dim('Your country, or your city if you like. Leave it empty to stay hidden.'),
      ),
      group(
        dim('They will see:'),
        line(`${S.form.stack.join(', ') || 'Stack hidden'} · ${S.form.place || 'Somewhere on Earth'}`, { color: YOU }),
      ),
      Button({ key: 'adult', label: `${S.form.adult ? '☑' : '☐'} I am 18 or older`, onPress: act.adult }),
      dim("Your prompts, code, files and Claude's answers stay on your computer."),
      row(
        Button({ key: 'save', label: S.ready ? 'Save' : 'Turn on h2h', variant: 'primary', dimColor: !S.form.adult, onPress: act.save }),
        Button({ key: 'cancel', label: 'Cancel', onPress: act.close }),
      ),
      S.warn && line(S.warn, { color: 'error' }),
    )

  if (S.stage === 'find')
    return stack(
      needs,
      line('Finding your human…', { bold: true }),
      dim('They will see this, and nothing else:'),
      profile(S.nick || 'You', YOU, S.profile),
      Button({ key: 'cancel', label: 'Cancel', onPress: act.close }),
    )

  if (S.stage === 'alone')
    return stack(
      needs,
      group(
        line('No other human found.', { bold: true }),
        line("We won't fake a human. That would defeat the whole purpose.", { color: THEM }),
        line('So this question is all yours.'),
      ),
      card(S.question),
      group(
        Input({ key: 'thought', label: 'Thoughts', placeholder: 'Take your time', value: '', rows: 3, submitLabel: 'keep thinking', onSubmit: act.thought }),
        dim('Only for you. h2h does not save or send this.'),
      ),
      ...S.thoughts.map((t) => line('· ' + t)),
      dim(S.claudeDone ? 'Claude is done. Finish your thought first, there is no rush.' : 'Still looking. If someone turns up, h2h asks before connecting you.'),
      row(
        Button({ key: 'another', label: 'Another question', onPress: act.another }),
        Button({ key: 'close', label: S.claudeDone ? 'Back to work' : 'Close', onPress: act.close }),
      ),
    )

  if (S.stage === 'invite')
    return stack(
      needs,
      line(S.friend ? `★ ${S.friend} just turned up. You starred each other.` : 'Someone just turned up. A real human.', { bold: true, color: THEM }),
      line('Do you want to talk?'),
      row(
        Button({ key: 'yes', label: S.answered ? 'Connecting…' : 'Say hello', variant: 'primary', onPress: act.accept }),
        Button({ key: 'no', label: 'Stay with my question', onPress: act.decline }),
      ),
    )

  if (S.stage === 'chat')
    return stack(
      needs,
      Box({ flexDirection: 'row', columnGap: 4, flexWrap: 'wrap', children: [profile(`You, as ${S.nick}`, YOU, S.profile), profile(S.peer.nick, THEM, S.peer)] }),
      card(S.question),
      S.msgs.length
        ? group(...S.msgs.slice(-8).map((m) => Text({ wrap: 'wrap', children: [Text({ bold: true, color: m.mine ? YOU : THEM, children: [m.mine ? 'You: ' : `${S.peer.nick}: `] }), m.text] })))
        : dim(S.again ? 'You know each other. Say hi again.' : 'Say hi, or go straight for the question.'),
      S.ending &&
        group(
          line(`${S.endMine ? 'Claude is done.' : 'Their Claude is done.'} Say goodbye. ${S.left}`, { bold: true, color: THEM }),
          line('■'.repeat(S.left) + '□'.repeat(Math.max(0, 10 - S.left)), { color: THEM }),
        ),
      S.warn && line(S.warn, { color: 'error' }),
      Input({ key: 'msg', placeholder: 'Say something human', value: S.draft, submitLabel: 'send', autoFocus: true, onSubmit: act.say }),
      row(
        Button({ key: 'question', label: 'Ask us another', onPress: act.question }),
        Button({ key: 'leave', label: 'Leave', onPress: act.leave }),
        Button({ key: 'report', label: 'Report and block', onPress: act.report }),
      ),
    )

  if (S.stage === 'rate')
    return stack(
      dim({ time: 'Time is up.', left: `${S.peer.nick} left the chat.`, gone: 'The connection was lost.', you: 'You left the chat.' }[S.why] ?? 'The chat is over.'),
      group(line(`How was talking to ${S.peer.nick}?`, { bold: true }), dim('They never see your rating.')),
      row(...['Meh', 'Good', 'Great'].map((r) => Button({ key: r, label: S.rating === r ? `● ${r}` : r, variant: S.rating === r ? 'primary' : 'secondary', onPress: () => act.rating(r) }))),
      group(
        Button({ key: 'star', label: S.star ? `★ You starred ${S.peer.nick}` : `☆ Star ${S.peer.nick}`, variant: S.star ? 'primary' : 'secondary', onPress: act.star }),
        dim('If they star you too, you are paired first next time.'),
      ),
      row(
        Button({ key: 'finish', label: 'Back to work', variant: 'primary', onPress: act.finish }),
        Button({ key: 'report', label: 'Report and block', onPress: act.report }),
      ),
    )

  return stack(
    line(S.warn || 'Something went wrong.', { color: 'error' }),
    row(Button({ key: 'retry', label: 'Try again', variant: 'primary', onPress: act.retry }), Button({ key: 'close', label: 'Close', onPress: act.close })),
  )
}
