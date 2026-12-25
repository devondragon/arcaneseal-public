# arcaneseal browser code

This is the browser code of [arcaneseal.com](https://arcaneseal.com), a site for self-destructing encrypted notes. The note is encrypted and decrypted in your browser, with the browser's Web Crypto. The link key and the password stay in the browser: creating a note sends only the encrypted note, a hash of a proof, how long the note should last and whether to keep it until then, the server answers with the note's ID, and opening it sends only the note ID and the proof.

## What is here

- `public/index.html`: the write page, served at `/`.
- `public/n.html`: the read page, served at `/n`.
- `public/encryption.html`: how the encryption works, served at `/encryption`.
- `public/privacy.html`: the privacy page, served at `/privacy`.
- `public/js/`: the pages' scripts. `note-crypto.js` holds the link, key, proof and note encryption code.
- `public/css/`: the pages' style sheet.
- `public/fonts/` and `public/img/`: the fonts and line drawings the style sheet uses.
- `public/robots.txt` and `public/sitemap.xml`: for search engines.
- `public/_headers`: the response headers Cloudflare adds to the pages, including the content security policy. Cloudflare reads this file and does not serve it.
- `SHA256SUMS`: the SHA-256 of every file under `public/`.

The site serves the files in `public/` as they are. There is no build step: no bundling, minifying or compiling, so the files here are byte for byte the files the site sends.

The server code (the API behind `/api/create` and `/api/open`), its settings and its secrets are not included.

## Checking the files

To check that the files in your copy match `SHA256SUMS`, run this in the folder that holds it:

```sh
shasum -a 256 -c SHA256SUMS
```

(`sha256sum -c SHA256SUMS` works too.) Each file should print `OK`.

To check a file against the live site, hash what the site serves and compare it with the file's line in `SHA256SUMS`. `index.html` is served at `/`, `n.html` at `/n`, `encryption.html` at `/encryption` and `privacy.html` at `/privacy`; every other file is served at its path under `public/`:

```sh
curl -s https://arcaneseal.com/ | shasum -a 256
curl -s https://arcaneseal.com/n | shasum -a 256
curl -s https://arcaneseal.com/js/note-crypto.js | shasum -a 256
```

## Security review

On December 24, 2026, before launch, we ran a high-effort security scan of the whole ArcaneSeal codebase, this browser code and the private server code, with Claude Mythos 5.2, an AI model from Anthropic. It used 107 research agents and took just under two hours. It reported no critical or high findings, 4 medium and 11 low. We addressed all 15, and the code here includes the changes.

## License

The code is under the MIT license (see `LICENSE`), except for the word list and the fonts.

The fonts in `public/fonts/`, EB Garamond and Geist, are under the SIL Open Font License 1.1. The license text for each is next to it.

`public/js/wordlist.js` is not under the MIT license. It is the EFF large word list by the Electronic Frontier Foundation (EFF), <https://www.eff.org/files/2016/07/18/eff_large_wordlist.txt>, used under the Creative Commons Attribution 4.0 International license (CC BY 4.0), <https://creativecommons.org/licenses/by/4.0/>. The dice numbers before each word were removed, and the words are kept in the source's order as a JavaScript array.
