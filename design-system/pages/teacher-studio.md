# Page Override: Teacher Studio (`teacher_studio.html`)

> Inherits all tokens & rules from `../MASTER.md`.

## Layout & Density Overrides
- **Viewport:** Desktop-first wide workspace (`max-w-[1600px]`), gracefully collapsing to stacked panels on `< 1024px` tablets and mobile.
- **Sticky Topbar:** Unifies brand badge, selected-question counter pill, Back to Main App link, Dark/Light theme toggle (`thkc_theme`), and primary Export/Print CTA with clear visual hierarchy (1 primary button, secondary outline buttons).
- **Theme Integration:** Load `css/variables.css` alongside Tailwind utility classes and map dark-mode overrides via `:root[data-theme="dark"]` CSS rules so cards, inputs, modals, and question previews render with crisp contrast in both Light and Dark themes.
- **Print Safety (NON-NEGOTIABLE):** `@media print` MUST force pure white background, black `#000000` ink, `Times New Roman 12pt`, and A4 portrait margins regardless of active screen theme.
