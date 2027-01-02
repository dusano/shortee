---
version: alpha
name: Shortee admin
description: The look of the admin pages of the router, Shortee turned inside out.
omitted:
  - motion
colors:
  primary: "#e0ff6e"
  on-primary: "#090909"
  surface: "#fafafa"
  on-surface: "#090909"
  muted: "#52525b"
  border: "#d4d4d8"
  error: "#b91c1c"
typography:
  title:
    fontFamily: system-ui, sans-serif
    fontSize: 20px
    fontWeight: 700
    lineHeight: 1.4
  body:
    fontFamily: system-ui, sans-serif
    fontSize: 16px
    fontWeight: 400
    lineHeight: 1.5
rounded:
  none: 0px
spacing:
  sm: 8px
  md: 16px
  lg: 32px
components:
  top-bar:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.title}"
    padding: "{spacing.md}"
  page:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body}"
  button:
    backgroundColor: "{colors.on-surface}"
    textColor: "{colors.primary}"
    typography: "{typography.body}"
    rounded: "{rounded.none}"
    padding: "{spacing.sm}"
  secondary-text:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.muted}"
  error-text:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.error}"
  divider:
    backgroundColor: "{colors.border}"
    height: 1px
---

# Shortee admin

## Overview

Shortee is a black page with a little lime. The admin pages are the reverse: a light page under a wide lime bar. The shared lime says it is still Shortee; the bar says you are in the admin.

## Colors

- **Lime (`primary`)** is the color of Shortee. It fills the top bar and is the text color of buttons. It is never text on the light page, where it cannot be read.
- **Black (`on-surface`)** is for text and fills buttons.
- **Gray (`muted`)** is for less important text, such as the email of the account.
- **Red (`error`)** is only for text that says something went wrong or is not allowed.

There is no dark mode: a dark admin page would look like Shortee.

## Typography

The system font, in two sizes: `title` in the top bar and for headings, `body` for everything else.

## Layout

- The top bar spans the full width of the window, at the top of every admin page, and holds the text `Shortee admin`.
- The content starts at the left edge, `lg` below the bar, with `md` at the sides. It is not centered like in Shortee, so that wide tables fit.
- Elements are `md` apart.

## Elevation & Depth

Flat: no shadows and no gradients.

## Shapes

All corners are square.

## Components

- **Button:** black with lime text.
- **Button in a table:** no fill, black text, a 1px black line around it.
- **Input:** white, black text, a 1px black line around it, its label above it. In a table, the heading of its column is the label.
- **Table:** full width, with a sideways scroll of its own when the window is too narrow, text aligned left, a thin `border` line under each row, no vertical lines.

## Do's and Don'ts

- Do show the lime bar on every admin page, also on errors and after logging out.
- Don't use a black page background.
- Don't load fonts, images or scripts.
