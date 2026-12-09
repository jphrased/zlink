# ZLink web preview

A single-file React mock-up of the app running on simulated data (the published preview artifact).
`index.html` is the built, self-contained page. To rebuild after editing `app.jsx`, `sim.js` or `style.css`:

```bash
cd preview && npm i --no-save react@18.3.1 react-dom@18.3.1 esbuild && bash build.sh
```
