---
name: Tandaza
description: "The back office of a route-to-market product, kept as a duplicate book: numbered pages, copy tints, rubber stamps."
colors:
  carbon: "#1f2552"
  carbon-deep: "#151a3d"
  carbon-soft: "#c9cce8"
  carbon-line: "#8088be"
  carbon-field: "#2a3266"
  carbon-wash: "#eceef8"
  serial: "#c8102e"
  copy-pink: "#f9dce1"
  copy-yellow: "#fbf0b8"
  ink-violet: "#5b3fa6"
  ink-green: "#1a6c41"
  ink-red: "#c0281f"
  ink-red-wash: "#fbeceb"
  paper: "#fbfbf9"
  page: "#ffffff"
  hover: "#f4f4f0"
  ink: "#1b1d2a"
  ink-2: "#565a6e"
  rule: "#dddcd6"
  edge: "#8b8d9b"
typography:
  wordmark:
    fontFamily: "Atkinson Hyperlegible Next Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 800
    lineHeight: "1.6rem"
    letterSpacing: "0.01em"
  headline:
    fontFamily: "Atkinson Hyperlegible Next Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.75rem"
    fontWeight: 700
    lineHeight: "2.1rem"
    letterSpacing: "-0.01em"
  title:
    fontFamily: "Atkinson Hyperlegible Next Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 700
    lineHeight: "1.5rem"
  body:
    fontFamily: "Atkinson Hyperlegible Next Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: "1.45rem"
  label:
    fontFamily: "Atkinson Hyperlegible Next Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 700
    lineHeight: "1.3rem"
  note:
    fontFamily: "Atkinson Hyperlegible Next Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: "1.3rem"
  figure:
    fontFamily: "Atkinson Hyperlegible Mono Variable, ui-monospace, SF Mono, Menlo, monospace"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: "1.45rem"
    letterSpacing: "-0.01em"
    fontFeature: "tnum"
  figure-total:
    fontFamily: "Atkinson Hyperlegible Mono Variable, ui-monospace, SF Mono, Menlo, monospace"
    fontSize: "1.75rem"
    fontWeight: 600
    lineHeight: "2.1rem"
    letterSpacing: "-0.01em"
    fontFeature: "tnum"
  serial:
    fontFamily: "Atkinson Hyperlegible Mono Variable, ui-monospace, SF Mono, Menlo, monospace"
    fontSize: "0.9375rem"
    fontWeight: 600
    lineHeight: "1.45rem"
    letterSpacing: "-0.01em"
    fontFeature: "tnum"
  stamp:
    fontFamily: "Atkinson Hyperlegible Next Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 700
    lineHeight: "1.1rem"
    letterSpacing: "0.1em"
  stamp-large:
    fontFamily: "Atkinson Hyperlegible Next Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "2rem"
    fontWeight: 800
    lineHeight: 1.25
    letterSpacing: "0.14em"
rounded:
  sm: "4px"
  md: "6px"
  lg: "8px"
  full: "999px"
spacing:
  "1": "4px"
  "2": "8px"
  "3": "12px"
  "4": "16px"
  "5": "20px"
  "6": "24px"
components:
  bar:
    backgroundColor: "{colors.carbon}"
    textColor: "{colors.page}"
  bar-section:
    textColor: "{colors.carbon-soft}"
    typography: "{typography.body}"
    padding: "0 8px"
  bar-section-current:
    textColor: "{colors.page}"
  bar-field:
    backgroundColor: "{colors.carbon-field}"
    textColor: "{colors.page}"
    rounded: "{rounded.md}"
    height: "40px"
  button-primary:
    backgroundColor: "{colors.carbon}"
    textColor: "{colors.page}"
    rounded: "{rounded.md}"
    padding: "0 16px"
    height: "40px"
  button-primary-hover:
    backgroundColor: "{colors.carbon-deep}"
  button-secondary:
    backgroundColor: "{colors.page}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "0 16px"
    height: "40px"
  button-secondary-hover:
    backgroundColor: "{colors.hover}"
  button-secondary-active:
    backgroundColor: "{colors.rule}"
  button-quiet:
    textColor: "{colors.carbon}"
    rounded: "{rounded.md}"
    padding: "0 16px"
    height: "40px"
  button-quiet-hover:
    backgroundColor: "{colors.carbon-wash}"
  button-danger:
    backgroundColor: "{colors.page}"
    textColor: "{colors.ink-red}"
    rounded: "{rounded.md}"
    padding: "0 16px"
    height: "40px"
  button-danger-hover:
    backgroundColor: "{colors.ink-red-wash}"
  button-on-carbon:
    backgroundColor: "{colors.page}"
    textColor: "{colors.carbon}"
    rounded: "{rounded.md}"
    padding: "0 16px"
    height: "40px"
  button-on-carbon-hover:
    backgroundColor: "{colors.carbon-wash}"
  button-on-carbon-active:
    backgroundColor: "{colors.carbon-soft}"
  button-small:
    padding: "0 12px"
    height: "32px"
  input:
    backgroundColor: "{colors.page}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "40px"
  input-invalid:
    backgroundColor: "{colors.ink-red-wash}"
  input-disabled:
    backgroundColor: "{colors.hover}"
    textColor: "{colors.ink-2}"
  panel:
    backgroundColor: "{colors.page}"
    rounded: "{rounded.lg}"
    padding: "16px"
  notice:
    backgroundColor: "{colors.page}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    padding: "12px 16px"
  refusal:
    textColor: "{colors.ink-red}"
  text-link:
    textColor: "{colors.carbon}"
  table-heading:
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    padding: "0 12px"
    height: "40px"
  table-row:
    backgroundColor: "{colors.page}"
    padding: "8px 12px"
    height: "48px"
  table-row-hover:
    backgroundColor: "{colors.hover}"
  table-row-accounts:
    backgroundColor: "{colors.copy-pink}"
  table-row-stores:
    backgroundColor: "{colors.copy-yellow}"
  serial:
    textColor: "{colors.serial}"
    typography: "{typography.serial}"
  stamp-confirmed:
    textColor: "{colors.ink-violet}"
    typography: "{typography.stamp}"
    rounded: "{rounded.sm}"
    padding: "0 8px"
    height: "24px"
  stamp-settled:
    textColor: "{colors.ink-green}"
  stamp-rejected:
    textColor: "{colors.ink-red}"
  stamp-low:
    textColor: "{colors.ink-red}"
  stamp-pending:
    textColor: "{colors.ink-2}"
  stamp-void:
    textColor: "{colors.ink-2}"
  stamp-large:
    typography: "{typography.stamp-large}"
    rounded: "{rounded.md}"
    padding: "8px 20px"
---

# Design System: Tandaza

## Overview

**Creative North Star: "The Duplicate Book"**

The system is named in the code after the carbon-copy delivery and receipt books traders write in. Every sale, payment and stock movement is a numbered page in the company's book, and what was decided about it is a rubber stamp. A carbon-blue bar runs across the top; under it, white pages lie on a paper ground. The book lends the screen four things and no more: its type, its palette, its density and one signature, the stamp.

It is a working surface for a desk in daylight. Lists are tables in white pages, forms are pages of their own, and every figure that is data is set in the mono face so columns line up. Rows are generous (48px at the least), controls are 40px, body text is 15px, and nothing is smaller than 12px. Colour is not decoration here: each one has a single job, and a screen that is all one kind of thing stays white. The system was chosen against the category's stat-card dashboard beside a grey side rail; the day is read as a list in time order with its total ruled off at the foot.

Motion marks a decision. A stamp presses in once when the person has just confirmed or rejected a document (it starts 12 percent large, turned 5 degrees and at 60 percent ink, and settles in 180ms), then never moves again. Colour changes on hover and focus take 150ms on one ease-out curve. Nothing animates as a page opens except the two signals that something is on its way: the loading shape pulses, and a button that is busy turns a small spinner. This is where the build departs from the plan of "nothing on page load". Under reduced motion every animation and transition is cut to nothing.

**Key Characteristics:**
- A carbon bar over paper, with white pages on it; flat, ruled, never shadowed at rest.
- Document numbers in serial red in the mono face, and nothing else that red.
- Copy tints that send a row to a desk: white for sales, pink for accounts, yellow for stores.
- State as a stamp: violet confirmed, green settled, red rejected or low, dashed for not yet, struck through for withdrawn.
- One face family: Atkinson Hyperlegible Next, with its Mono for figures.
- Nothing is cut short with an ellipsis; what holds a name grows instead.

## Colors

A printed book's palette: one carbon blue, a paper white, one red for the printed number, two tints for the copies, and three stamp inks. Tailwind's default palette is switched off, so only these colours exist.

### Primary
- **Carbon** (#1f2552): the bar across the top, the primary button, links, the focus ring, the caret and checked controls.
- **Carbon Deep** (#151a3d): the primary button under the pointer; at 45 percent, the veil behind a dialog or the menu sheet.
- **Carbon Soft** (#c9cce8): secondary text on carbon (sections not in view, the company's name, the person's role), the resting underline of a link, and the bar's own button while pressed. Tinted from carbon, never grey.
- **Carbon Line** (#8088be): the edge of things on the bar: the search field and the divider before the company's name. 4.3:1 against the bar, so the field's edge can be seen.
- **Carbon Field** (#2a3266): the ground of the search field on the bar, and what a bar control shows under the pointer.
- **Carbon Wash** (#eceef8): the faintest carbon: the page in view in the narrow menu, the highlighted item of a menu or picker, a quiet button under the pointer.

### Secondary
- **Serial Red** (#c8102e): document numbers (SO-000127, RC-000088) and the underline of a number that is a link, at 35 percent until pointed at.

### Tertiary
- **Accounts' Pink** (#f9dce1): the ground of a row that belongs to accounts: a payment in the day's book, a payment or credit on a statement.
- **Stores' Yellow** (#fbf0b8): the ground of a row that belongs to the stores: a stock movement in the day's book, a van or a product running low. Also the text selection, and the focus ring on the carbon bar.
- **Violet Ink** (#5b3fa6): the stamp on a confirmed order.
- **Green Ink** (#1a6c41): the stamp on a payment accounts have confirmed; the mark on a message that something was done. It holds 5.0:1 on the accounts' pink, the palest ground it is stamped on.
- **Red Ink** (#c0281f): refusal. The rejected and low stamps, the message beside a field the server refused, the button that rejects or switches off.
- **Red Ink Wash** (#fbeceb): the ground of a refused field, and of a refusing button under the pointer.

### Neutral
- **Paper** (#fbfbf9): the ground of every screen.
- **Page** (#ffffff): tables, panels, fields, anything written on.
- **Hover** (#f4f4f0): an untinted row or a plain button under the pointer; the ground of a disabled field.
- **Ink** (#1b1d2a): text.
- **Second Ink** (#565a6e): secondary text, placeholders, notes under figures, the dashed and struck-through stamps.
- **Rule** (#dddcd6): hairlines between rows and around pages; the loading shape.
- **Edge** (#8b8d9b): the edge of a control, which must be seen as a boundary (3.3:1 on white).

### Named Rules
**The Serial Rule.** Serial red is for document numbers and nothing else. It is always in the mono face at weight 600. A refusal is a different red, the ink.

**The Desk Rule.** A tint says whose desk a row belongs to. Only a list that mixes desks is tinted (the day's book, a statement), or a row that needs the stores' eye (stock running low). A list of one kind of thing stays white.

**The Tint Holds Rule.** A tinted row keeps its tint under the pointer. Any deeper tint takes the red and green inks stamped on it under 4.5:1, and the tint is already saying something. Only white rows change under the pointer.

**The Ink Rule.** Violet, green and red are inks: they are outlines and words on the page, never fills. The page shows through a stamp.

## Typography

**Display Font:** Atkinson Hyperlegible Next Variable (with ui-sans-serif, system-ui, sans-serif)
**Body Font:** Atkinson Hyperlegible Next Variable (with ui-sans-serif, system-ui, sans-serif)
**Label/Mono Font:** Atkinson Hyperlegible Mono Variable (with ui-monospace, SF Mono, Menlo, monospace)

**Character:** One legible family doing every job, as a printed form does. Hierarchy comes from weight (400, 500, 600, 700, and 800 kept for the name and the large stamp) and from the mono face marking what is data.

### Hierarchy
- **Wordmark** (800, 1.25rem, +0.01em): "Tandaza" on the carbon bar. Type only; there is no logo.
- **Headline** (700, 1.75rem, line-height 2.1rem, -0.01em): the page's name, one per page. A document's page writes its number in serial red inside it. A long title breaks anywhere before it widens the page.
- **Title** (700, 1.0625rem, line-height 1.5rem): the heading of a panel or of a group of fields. Dialog titles and the headings of full-page messages step up to 1.25rem.
- **Body** (400, 0.9375rem, line-height 1.45rem): everything else. 600 for links, buttons and field labels (700 for a link that names what is in view); 500 for a value beside its label. Prose is held to 60 to 68ch.
- **Label** (700, 0.875rem, line-height 1.3rem): column headings, in sentence case.
- **Note** (400, 0.875rem, second ink): hints, the line under a figure, the quiet line beside a page's name. The smallest running text is 0.75rem, used for the person's role on the bar.
- **Figure** (mono, 400, tabular, -0.01em): money, quantities, dates and clock times, right-aligned in tables. The foot of the day's page sets its three figures at 1.75rem and 600 (1.25rem on a narrow screen), and a payment's own page sets its amount the same way. The total that closes a document is 1.0625rem at 700; a total over a list is 1.0625rem at 600.
- **Stamp** (700, 0.75rem, +0.1em, capitals) and **Large Stamp** (800, 2rem, +0.14em, capitals; its date-and-name line is mono, 800, 0.875rem, +0.12em).

### Named Rules
**The Mono Figures Rule.** A value that is data is in the mono face with tabular figures: money, quantities, moments, document numbers. The currency is named once, in the column heading or beside the title, never on each figure.

**The Capitals Rule.** Spaced capitals belong to stamps. Headings, column headings, buttons and labels are sentence case at normal spacing.

**The Fixed Scale Rule.** Seven sizes, 0.75rem to 2rem, set in rem and never fluid. Nothing is under 12px.

## Layout

One centred column up to 1440px wide with 16px gutters (24px from 640px), shared by the bar and the page so their edges line up. A page starts 24px under the bar and ends with 64px of paper. A form is held to 48rem; sign-in to 24rem. Rhythm is on a 4px step: 12px inside cells and controls, 16px inside panels, 20px between fields, 24px between panels.

A page is a heading row (name, a quiet line beside it, actions at the right) over white panels. Panels sit side by side or stacked, 24px apart, and are never nested. Where a page has a main panel and a side column, the split is unequal with the main panel on the left: 1.8 to 1 on Today from 1120px, 1.4 to 1 on a customer from 1280px.

The bar stays at the top as the page scrolls. It has no fixed height: it is 56px at the least (64px from 640px) and grows when a long company name or a long person's name runs onto a second line. The company's name is held between 80px and 224px wide and the person's name and role to 160px, and both wrap within that; neither is cut. When the bar is full the search field gives way first, from 256px down to 240px and no narrower, and only then does the company's name narrow. The bar shown before anyone is signed in carries only the name and is a fixed 56px (64px from 640px).

A section with more than one page shows its pages as a row of tabs on white directly under the bar. Three widths are named for the bar: the sections fit from 1120px, the company's name joins at 1280px, and the person's name replaces their initials at 1440px, which is as wide as the bar ever gets. Under 1120px the sections move into a 320px menu sheet from the right, which lists every page one tap away; under 768px the search field moves there too.

Tables answer the width rather than scroll. Under 768px only the columns marked essential stay (two, or three slim ones), and others either become a second line under an essential column or are dropped; the filters fold behind a "Filters" button while the search box stays. Columns that are only good to know appear from 1280px.

### Named Rules
**The Whole Name Rule.** Nothing is cut short with an ellipsis: not in a table, a picker, a menu or the bar. A name that does not fit runs onto a second line and what holds it grows, because names here end in what tells them apart. In a table the column that fills the space wraps and every other cell stays on one line; rows are 48px at the least and grow when a name wraps. A picker's face and its options, a menu's heading, and the company's and the person's names on the bar wrap the same way. A name may be held to a width only where it wraps within it.

## Elevation & Depth

Flat. Depth is paper under page: a white panel with a hairline edge on a slightly warm ground. Nothing on the page casts a shadow at rest, and hover never lifts anything.

### Shadow Vocabulary
- **Float** (`box-shadow: 0 1px 2px rgb(27 29 42 / 0.08), 0 10px 28px rgb(27 29 42 / 0.16)`): for what floats above the page: a dialog, a menu, a picker's list, the menu sheet, a message in the corner, a bar of actions held to the bottom of the window.

### Named Rules
**The Float Rule.** Only things that float above the page cast a shadow, there is one shadow, and it falls downwards.

## Shapes

Lightly eased corners on a ruled page: 4px for stamps and small marks, 6px for controls, 8px for pages and panels. The only full round is the person's initials on the bar. Edges are 1px hairlines: the rule colour around pages and between rows, the darker edge colour around controls. The focus ring is the same everywhere: 3px of carbon, 2px clear of what it surrounds; on the carbon bar it is the stores' yellow.

The section in view on the bar is marked by a 3px white line under its name; the page in view in the tabs by a 2px carbon line.

### Named Rules
**The Ruled Off Rule.** The double rule (3px, ink) means one thing: ruled off. It runs across the head of a page (the day's total, the sign-in page) and under the figure that is the result of a sum (the day's result, the total that closes a document). A total is not ruled off until its figure is there. A refusal is red ink over a single red rule.

**The One Turn Rule.** The large stamp is set 2 degrees off straight. Nothing else on any screen is set at an angle.

## Components

Plain, native and exact. Each control is the platform's own element with the system's edge, so it behaves as people expect; the one piece with character is the stamp.

### Buttons
- **Shape:** one shape everywhere (6px radius), 40px tall with 16px sides, or 32px with 12px sides in a list or pager; weight 600. The variant says how much the action matters.
- **Primary:** carbon with white words; carbon deep under the pointer. The one thing the page is for, at most one per view.
- **Secondary (the default):** white with the edge colour around it; the hover ground under the pointer, the rule colour when pressed.
- **Quiet:** carbon words with a soft underline and no box; a carbon wash under the pointer. A way out, or a minor action beside a primary one.
- **Danger:** white with red ink for words and edge; the red wash under the pointer. Something that undoes or refuses.
- **On carbon:** white with carbon words: the bar's own primary action ("New sale"). A carbon wash under the pointer, carbon soft when pressed.
- **States:** colour changes over 150ms. Disabled is 55 percent. A busy button shows a small turning spinner in place of its icon and takes no more presses.

### Stamps
The signature. The word in spaced capitals inside an outline, in that state's ink, with the page showing through.
- **Small:** 24px tall, a 1.5px outline, 4px corners, set straight. In lists.
- **Large:** the face's 800 weight at 2rem, a 3px outline with a hairline inside it, 6px corners, turned 2 degrees, with the date and who stamped it underneath. On a document's own page, and on the newest rejected payment under "Needs attention"; one to a view.
- **Inks:** violet for a confirmed order, green for a payment accounts have confirmed, red for rejected and for stock running low, a dashed outline in second ink for not yet (a draft, a payment waiting), a struck-through word in second ink for a cancelled order.
- **Landing:** when the person has just made the decision, the stamp presses in once over 180ms. A stamp that was already there when the page opened does not move.

### Cards / Containers
- **Corner Style:** 8px.
- **Background:** white on the paper ground.
- **Shadow Strategy:** none; see Elevation & Depth.
- **Border:** a 1px hairline in the rule colour. An optional heading row (48px at the least) is ruled off from the body by the same hairline.
- **Internal Padding:** 16px, or none when the panel holds a table, which brings its own.

### Tables
- **Rows:** 48px at the least, a hairline above each, 12px sides. Column headings are 40px, 0.875rem at 700, with no ground of their own. Figures are right-aligned.
- **Tints:** white, the accounts' pink or the stores' yellow, by the Desk Rule. A white row takes the hover ground under the pointer; a tinted one does not change.
- **Document numbers:** serial red, mono, 600; as a link, underlined in the same red.
- **Loading:** grey bars in the shape of the rows to come, pulsing; rows already shown stay at 60 percent while the next arrive.
- **Under the table:** a pager that says which span is in view ("Showing 1 to 10 of 104 documents") with small Previous and Next buttons.
- **A total:** figures under a double rule across the head of their own page, with the result of the sum ruled off underneath.
- **Totals over a list:** a row along the top of the list's panel, above the table, with a hairline under it: each label at 0.875rem in second ink over its figure at 1.0625rem and 600.

### Sums
The figures that close a document (subtotal, tax, total), one to a line, held to 24rem wide with 4px between lines. The label is on the left in second ink; the figure is on the right at weight 500. The total is 1.0625rem at 700 with the double rule (3px, ink) under it. A figure that is not there yet shows a dash in the mono face in second ink, and a total with no figure is not ruled off.

### Inputs / Fields
- **Style:** 40px tall, white, the edge colour around it, 6px corners, 12px sides. The label sits above at weight 600; a field that is not needed says "optional" after its label. Hints go under the control. Money, quantity and date fields are in the mono face; money and quantities are right-aligned.
- **Hover / Focus:** the edge darkens to second ink under the pointer; focus is the one carbon ring.
- **Error:** the edge turns red ink, the ground the red wash, and the server's words sit under the field in red ink at weight 500. A message with no field to sit beside goes at the top of the form in red ink over a single red rule.
- **Disabled:** the hover ground with second-ink text.
- **Picker:** for a choice from a list too long to load whole. Its face has a text field's edge, ground and states, is 40px at the least with 6px above and below its words, and grows when a long name runs onto a second line. Its list is a floating page at least 256px wide with a 40px search field ruled off at its head and up to 256px of options. An option is 40px at the least, wraps, and can carry a second line at 0.875rem in second ink; the highlighted option has a carbon wash ground and the chosen one a carbon tick.

### Refusals and notices
- **Refusal:** the server's sentence for something it refused, where that is not beside a field: inside the dialog that asked, above a group of ticks, under a line. Red ink at weight 600 over one 1px red rule with 8px between them, the same as the top of a form. A small form, for under a line of a table or a row of a form, is 0.875rem at 500 with no rule, the size of a field's own message.
- **Notice:** something true about the page that is not a failure. A white box with a 1px hairline in the rule colour, 8px corners, 16px sides and 12px above and below, in plain ink, with 20px under it. It is not red and carries no icon.
- **Something could not be loaded:** the server's sentence in red ink at weight 600, centred and held to 28rem, over a small "Try again" button. The button is left out when the server refused the request (a 4xx), because asking again would be refused the same way.

### Navigation
- **The bar:** carbon, with the name, the company, the sections, a search field (carbon field ground, carbon line edge), "New sale" and the person. Sections are weight 600 in carbon soft; white under the pointer; the one in view is white over a 3px white line. The company's name (0.875rem, carbon soft) and the person's name (0.875rem at 700) over their role (0.75rem, carbon soft) are set at a line-height of 1.25 and wrap; the bar grows to hold them.
- **Page tabs:** on white under the bar, 44px tall, weight 600 in second ink; the page in view is ink over a 2px carbon line.
- **Narrow:** a menu sheet lists every page at 44px a row; the page in view has a carbon wash ground and carbon words.
- **Links in the page:** one look for a name or a word that leads somewhere: carbon at weight 600, underlined in carbon soft 4px under the words, the underline turning carbon under the pointer. A link that names what is in view is weight 700 over a 2px carbon underline, so the mark is not colour alone. A document number that is a link keeps the serial look; an action that changes the page is a button.
- **The way back:** above a page's name, an arrow and a label at 0.875rem and 600 in carbon, underlined only under the pointer.

### Overlays
A dialog is only for a decision that needs a reason or a second look; a form is a page. Dialogs, menus and pickers' lists are white pages with a hairline edge, 8px corners and the float shadow. A dialog and the menu sheet sit over a veil of carbon deep at 45 percent; a menu and a picker's list do not. They appear without animation. Messages that confirm an action sit at the bottom right, in the same dress, with a green or red mark.
- **Dialog:** up to 32rem wide and never nearer than 16px to the screen's edge, with 20px inside. Its title is 1.25rem at 700 with a 36px close button beside it; its buttons are at the foot, the action first. What the server refuses is said inside it as a refusal, and it stays open. When the decision can no longer be made, the close button at the head and the dialog's own buttons give way to one plain "Close" button, and the refusal stays to be read.
- **Menu:** at least 208px wide, at most 26rem, and held inside the screen with an 8px margin on every side. Its heading is 0.875rem in second ink over a hairline and wraps anywhere. An item is weight 500 and 40px at the least with 8px above and below, so it grows when its words wrap; the highlighted item has a carbon wash ground, or red ink on the red wash for one that undoes.

### In use or switched off
A record that is not a document (a customer, a product, a van, a person) is never stamped. It says "Active" in ink or "Switched off" in second ink, in plain words.

## Do's and Don'ts

### Do:
- **Do** write every document number with the serial style: mono, weight 600, serial red (#c8102e).
- **Do** show the state of an order or a payment, and stock running low, as a stamp, and choose its ink by what was decided: violet, green, red, dashed, struck through.
- **Do** tint a row only by whose desk it belongs to, and only in a list that mixes desks or on a row the stores must act on.
- **Do** let the filling column of a table wrap onto a second line, and let the row grow past 48px to hold it.
- **Do** let whatever holds a name grow when the name wraps: a row, a picker's face, a menu, the bar.
- **Do** keep the double rule for what is ruled off: the head of a page, and the result of a sum.
- **Do** set money, quantities, dates and times in the mono face, right-aligned in tables, with the currency named once.
- **Do** keep one primary button to a view, and name each button by its action in sentence case.
- **Do** keep controls at 40px, rows at 48px or more, and text at 12px or more.
- **Do** say every state in words as well as colour: a stamp carries its word, a refusal its sentence.
- **Do** say a refusal in red ink (#c0281f) over one red rule wherever it is said, and say what is true but not a failure in a notice in plain ink.
- **Do** give a link in the page the one link look: carbon at weight 600 over a carbon soft underline, and weight 700 over a 2px carbon underline when it names what is in view.
- **Do** play the stamp's landing once, only when the person has just made the decision it records.

### Don't:
- **Don't** use serial red for anything but a document number. Errors and refusals are red ink (#c0281f).
- **Don't** deepen a tint under the pointer, or use a deeper pink or yellow as a ground: the red and green inks fall under 4.5:1 on it.
- **Don't** stamp a record that is switched off, or anything that is not the state of a document or stock running low. Say it in words.
- **Don't** fill a stamp with colour, and don't make any other pill, badge or chip for a state.
- **Don't** cut anything short with an ellipsis, anywhere: not in a table, a picker, a menu or the bar. No truncation, no line clamp, and no width on a name that it cannot wrap within.
- **Don't** show a button that cannot work: no "Try again" after the server refused, and only "Close" in a dialog whose decision can no longer be made.
- **Don't** set anything but the large stamp at an angle.
- **Don't** put a shadow on anything that does not float above the page, and don't nest one panel inside another.
- **Don't** use a colour that is not a token; Tailwind's default palette is switched off on purpose.
- **Don't** set spaced capitals anywhere but on a stamp.
- **Don't** animate anything as a page opens beyond the loading shape, and don't put a form in a dialog.
