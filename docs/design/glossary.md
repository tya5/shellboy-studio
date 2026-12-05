# Glossary

| In the interface (English and Japanese) and new release notes | In design docs and code |
| --- | --- |
| **Core** | The **owner** is the running Core process that owns one data directory. |
| **Studio** (or **Studio server process** when needed) | The **bridge** is the Studio server process between the browser and the owner. |

For the API exposed to hosted apps, write **the bridge's app API** in technical prose. Do not use *gateway* for Studio or this API. Existing configuration names and wire fields are unchanged.
