# Vendored frontend libraries

These files are served locally so the chat works without a CDN or network
connection at runtime.

| Library | Version | License | Source |
| --- | --- | --- | --- |
| [marked](https://github.com/markedjs/marked) | 15.0.12 | MIT | `marked.min.js`, `LICENSE-marked` |
| [DOMPurify](https://github.com/cure53/DOMPurify) | 3.2.6 | Apache-2.0 / MPL-2.0 | `purify.min.js`, `LICENSE-DOMPurify` |
| [highlight.js](https://highlightjs.org/) | 11.11.1 | BSD-3-Clause | `highlight.min.js`, `LICENSE-highlight.js` |
| [KaTeX](https://katex.org/) | 0.16.22 | MIT | `katex/`, `LICENSE-KaTeX` |

KaTeX's `katex.min.css`, `katex.min.js`, and the full `fonts/` directory are
included so formulas render offline. The CSS is unmodified apart from being
used from this directory.
