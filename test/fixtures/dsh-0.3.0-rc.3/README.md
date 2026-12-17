# DSH 0.3.0-rc.2 theme fixture

`theme/` contains verbatim copies of the token-definition stylesheets shipped in
`@deepseek-ai/dsh-client-ui-theme@0.3.0-rc.2` (MIT):

- `design-platform.css` — light palette on `body`, dark palette on
  `body[data-ds-dark-theme]`, static primitives and semantic `--dsw-alias-*` tokens;
- `base.css` — shared radius/font properties on `:root` and settings-card aliases on `body`;
- `gradient-shadow-text.css` — shared shadow and elevation tokens on `body` / `body, body *`,
  plus the dark-mode gradient overrides.

`LICENSE` is the upstream package's MIT license text, vendored beside the copies.
`theme/manifest.json` records the source package version, byte sizes and SHA-256 of every
copy. The fixture exists so `node test/theme.mjs` can compute real light and dark values
without requiring a DSH installation. When `DSH_INSTALL_DIR` points at an installed
0.3.0-rc.2 runtime, the test also verifies that each fixture file is byte-identical to the
installed stylesheet.
