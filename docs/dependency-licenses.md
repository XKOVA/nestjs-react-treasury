# Dependency Licenses

`npm run licenses` reads `package-lock.json` and checks every locked entry's declared license against a short list of reviewed identifiers (MIT, Apache-2.0, ISC, BSD-3-Clause, 0BSD, MPL-2.0, PSF-2.0). `busboy` and `streamsearch` omit license metadata; the script accepts them only when their shipped `LICENSE` file contains the MIT grant and disclaimer. Any other identifier, a missing license, or a custom license fails the check and is listed by package path and version.

The script runs as part of `npm run check`. When a dependency upgrade introduces a new license, review its actual shipped text before adding an identifier; do not add a broad exception.

The browser build also writes `BROWSER_DEPENDENCY_INVENTORY.json` and `THIRD_PARTY_NOTICES.txt` from the modules actually emitted into the bundle (`npm run notices`). See [NOTICE](../NOTICE.md) for attribution and [dependency advisories](dependency-advisories.md) for security advisories.
