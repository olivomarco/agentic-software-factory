---
name: Todo
description: A small todo app that gives the agentic software factory real work to do.
colors:
  violet: "#6540d6"
  violet-deep: "#4d2bb6"
  magenta: "#bb245e"
  magenta-deep: "#9b184a"
  overdue-red: "#b00020"
  ink: "#291d40"
  muted-ink: "#6b627a"
  field-border: "#8170a6"
  paper: "#ffffff"
  wash-lilac: "#eee5ff"
  wash-mint: "#ddf8f3"
  night: "#120c20"
  night-card: "#1e1633"
  night-ink: "#f1ebff"
  night-muted: "#b8aecb"
  night-border: "#a595cc"
  night-violet: "#cfbfff"
  night-overdue: "#ff9aab"
typography:
  headline:
    fontFamily: "system-ui, sans-serif"
    fontSize: "2rem"
    fontWeight: 700
  body:
    fontFamily: "system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
  label:
    fontFamily: "system-ui, sans-serif"
    fontSize: "0.85rem"
    fontWeight: 400
rounded:
  sm: "6px"
  md: "8px"
spacing:
  xs: "0.25rem"
  sm: "0.5rem"
  lg: "1.5rem"
  xl: "3rem"
components:
  button-primary:
    backgroundColor: "{colors.violet}"
    textColor: "{colors.paper}"
    rounded: "{rounded.sm}"
    padding: "0.5rem 0.8rem"
  button-primary-hover:
    backgroundColor: "{colors.violet-deep}"
  button-delete:
    backgroundColor: "{colors.magenta}"
    textColor: "{colors.paper}"
    rounded: "{rounded.sm}"
    padding: "0.5rem 0.8rem"
  button-delete-hover:
    backgroundColor: "{colors.magenta-deep}"
  input:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "0.5rem"
  card:
    backgroundColor: "{colors.paper}"
    rounded: "{rounded.md}"
    padding: "1.5rem"
    width: "480px"
---

# Design System: Todo

<!-- impeccable:design-map -->
Name: Todo
Colors: primary: violet #6540d6; secondary: magenta #bb245e; tertiary: overdue-red #b00020; neutral: ink #291d40
Fonts: system-ui (headline, body, label)
Spacing: xs 0.25rem, sm 0.5rem, lg 1.5rem, xl 3rem
Radius: sm 6px, md 8px
North Star: "The Pocket Checklist"
Rules:
- The Delete Is Magenta Rule. Magenta means "remove".
- The AA Both Ways Rule. Every text and background pair meets 4.5:1 in both themes; a new colour needs its dark-theme value in the same change.
Don't:
- Don't add web fonts or icon libraries; the project has no dependencies.
- Don't use magenta for anything except removing.
- Don't add shadows beyond the card's.
Do:
- Do keep every control labelled with visible text or an accessible name.
- Do add the dark-theme value for any colour you introduce.
- Do keep the 2px focus outline on every new interactive element.
Full: .impeccable/design-full.md (read a section when you need its detail)
