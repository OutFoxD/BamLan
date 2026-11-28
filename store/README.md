# Play Store release kit

Everything needed to put BamLan on Google Play.

| File | What |
| --- | --- |
| `listing.en-US.md`, `listing.de-DE.md` | App name, short and full description |
| `graphics/icon-512.png` | Store icon |
| `graphics/feature-graphic.png` | 1024 × 500 feature graphic |
| `graphics/screenshots/` | 5 phone screenshots, 1080 × 1920 |
| `privacy-policy.md` / `.html` | Privacy policy (English + German) |
| `play-console-answers.md` | Answers for App content: app access, ads, content rating, target audience, data safety |

The logo source is `../branding/make_logo.py`; it regenerates the SVGs and every icon PNG.

## Before you publish

1. **Fill in the placeholders** in `privacy-policy.md` and `privacy-policy.html`: `{{DEVELOPER_NAME}}` and `{{CONTACT_EMAIL}}`.
2. **Host the privacy policy** at a public URL. The BamLan repo is private, so GitHub Pages won't serve it from here. Options: put `privacy-policy.html` on your portfolio site, a GitHub Gist, or any static host.
3. **Decide on the name.** See "Name and trademarks" below.

## Release steps

1. **Developer account:** Play Console, personal account, one-time US$25 fee, identity check.
2. **Trader status:** Play Console asks whether you're a trader under the EU Digital Services Act. For a free hobby app with no ads or payments, **non-trader** is usually right; traders must show contact details publicly. Check the help text in Play Console.
3. **Create the app:** default language English (United States), App, Free.
4. **Store listing:** copy the texts and upload the graphics from this folder. Add the German translation if you like.
5. **App content:** follow `play-console-answers.md`.
6. **Build the release bundle:**
   ```
   npx eas-cli@latest build -p android --profile production
   ```
   This makes an `.aab` signed with the upload key Expo created for you; Google re-signs it for users (Play App Signing).
7. **Upload the first build by hand** in Play Console → Testing → Closed testing → Create release. Google requires the very first upload to go through the website. Later builds can go up with `npx eas-cli@latest submit -p android` once you add a Google service-account key.
8. **Closed test:** new personal accounts must run a closed test with **at least 12 testers opted in for 14 days in a row** before production access is unlocked. Then apply for production access in Play Console.
9. **Production:** promote the tested build.

## Name and trademarks

I'm not a lawyer; this is what the app does to stay on the safe side, and one open point.

- The app, icon and store graphics contain **no Bambu Lab logos, artwork or screenshots of Bambu Lab software**. The logo is original (a dome printed layer by layer, with a LAN plug as the print head).
- "Bambu Lab" and printer model names appear only to say what the app is compatible with, together with a clear "independent app, not affiliated" note in the store description and in the app (About screen).
- **Open point: the name "BamLan".** "Bam" echoes "Bambu", and Google Play's impersonation policy and trademark law both care about names that could make people think an app comes from another company. A clearly different name is the lower-risk choice. Search Google Play and the EU trademark database (TMview) before settling on one.
- Third-party licenses are listed in the app (About → Open-source software, generated with `npm run licenses`).
