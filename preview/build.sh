set -e
cd /home/claude/preview2
npx esbuild app.jsx --bundle --alias:expo-sqlite/kv-store=./kvstub.js --minify --format=iife --define:process.env.NODE_ENV='"production"' --jsx=automatic --outfile=bundle.js --log-level=warning
python3 - <<'PY'
import re
html=open('index.html').read(); js=open('bundle.js').read().replace('</script','<\\/script'); css=open('style.css').read()
html=re.sub(r'<style>.*?</style>', lambda m:'<style>'+css+'</style>', html, count=1, flags=re.S)
html=re.sub(r'<script>.*</script>', lambda m:'<script>'+js+'</script>', html, count=1, flags=re.S)
open('index.html','w').write(html)
PY
