# pingy

A simple internet speed test for Firefox. One click on **Go** measures your ping, jitter, download and upload speed.

![Pingy before, during and after a test, in light and dark mode](docs/screenshot.png)

- Live speed readout and a progress ring while the test runs
- Ping, jitter, download, upload and how much data the test used
- Your last 6 results, so you can compare Wi-Fi vs mobile, or morning vs night
- Follows your system's light or dark mode
- Nothing to install besides the extension

## How it works

Pingy tests against Cloudflare's speed test servers, the same ones [speed.cloudflare.com](https://speed.cloudflare.com) uses. Cloudflare has servers in most countries, so the test usually runs against one close to you.

| Step | What happens |
|---|---|
| Ping | 12 tiny requests; Pingy shows the median round-trip time. Jitter is how much those times vary. |
| Download | 4 connections download test data for 8 seconds. |
| Upload | 3 connections upload random data for 8 seconds. Chunks start small and grow, so slow and fast lines both measure well. |

The first second of download and upload is ignored while the connections speed up. A test uses roughly 10–150 MB of data depending on your speed, so keep that in mind on a capped mobile plan.

Results can differ a little from Speedtest.net or fast.com. Each service uses its own servers and method, so compare Pingy results with other Pingy results.

## Install

### Quick test (removed when Firefox closes)
1. Go to `about:debugging#/runtime/this-firefox`
2. Click **Load Temporary Add-on…** and choose `extension/manifest.json`

### Install permanently
Regular Firefox only keeps extensions signed by Mozilla. Signing is free and doesn't publish anything:

1. Zip the **contents** of the `extension` folder, so `manifest.json` sits at the top of the zip.
2. At [addons.mozilla.org/developers](https://addons.mozilla.org/developers/), click **Submit a New Add-on**.
3. Choose **On your own** (nothing gets published) and upload the zip.
4. When it's approved, download the `.xpi` and drag it onto Firefox.

The extension ID in `extension/manifest.json` must be unique on Mozilla's site. If the upload says it's taken, change it and upload again. To upload a new version later, raise `"version"` first.

## Privacy

Pingy has no servers, accounts or analytics. Your results stay in Firefox's local storage. The only network requests go to `speed.cloudflare.com` to run the test and to show your provider and the test server.

## Project layout

```
pingy/
├── extension/
│   ├── manifest.json
│   ├── speedtest.js       the measuring engine
│   ├── popup/             popup.html, popup.css, popup.js
│   ├── icons/pingy.svg
│   └── fonts/             Sora (SIL Open Font License)
└── docs/screenshot.png
```

## Credits

Made by [@tatssuya0](https://github.com/tatssuya0).
Built together with [Claude](https://claude.ai), an AI assistant by Anthropic.
Speed tests run on [Cloudflare's](https://speed.cloudflare.com) network.

## License

MIT. The bundled Sora font is under the SIL Open Font License (`extension/fonts/OFL.txt`).
