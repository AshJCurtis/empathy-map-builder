# Empathy map builder

I don't have a Lucid or Miro account, so instead of signing up for one, I've built my own tool for creating an empathy map with a team. It's by me, [Ash Curtis](https://ashjcurtis.github.io/).

[Try the empathy map builder](https://ashjcurtis.github.io/empathy-map-builder/.)

![The words "Walk a mile" next to a screen print of a high-top trainer](social-preview.png)

Please note, this next section has been written by AI, not me. You might find it useful if you need a more in-depth explanation of the tool, but it's not my voice.

## How it works

One person shares their screen and leads. Everyone else can join with a link or a code and add notes from their own screen. The tool asks 6 questions about an audience, with follow-up questions to keep people talking. Each answer prints another part of the shoe.

- **Hunches** print in one colour. **Evidence** prints in full colour, so you can see how much you're guessing.
- The last step turns your notes into decisions.
- You can come back to a map for 30 days after the last change.
- You can save a poster, a spreadsheet or plain text.
- There's a calm version for sensitive subjects, with no shoe, bright colours or movement.

There's a short guide in the tool for anyone leading a session for the first time.

## Design system

The [design system](https://ashjcurtis.github.io/empathy-map-builder/design-system.html) shows the colours, type, parts and words the tool uses, with live examples. Check it before you change or add anything.

## Privacy

Maps are stored online so people can join. Each map is deleted 30 days after its last change, or when the person leading deletes it. Anyone with the link or code can see the notes while the map is online, so leave out names and private details about real people.

If the online service is off, your notes stay in your browser. [How the service works](service/README.md).

I count daily totals, such as visits and maps started. There are no cookies, and the totals don't include names, notes or codes. The [privacy page](https://ashjcurtis.github.io/empathy-map-builder/privacy.html) explains what's stored and how to turn counting off.

The fonts and the PDF library are part of this project, so nothing loads from other companies' sites apart from the online service.

## Accessibility

The tool is designed to work with a keyboard, on small screens and with motion turned off. It passes automated accessibility checks, but it hasn't been tested with a screen reader yet. If something doesn't work for you, please open an issue.

## How it was made

I came up with the idea and directed the design. I used Claude, an AI tool, to build it and draw the shoe.
