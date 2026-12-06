# Charge backend/.env dans l'environnement du shell (à sourcer depuis backend/).
# L'application lit .env elle-même (dotenv), mais pm2 ou un shell ne le transmettent pas aux scripts :
# sans ce chargement, DATABASE_URL et DATA_ENCRYPTION_KEY seraient absentes. Les variables déjà
# définies dans l'environnement sont prioritaires et ne sont jamais écrasées. Le fichier est lu par
# dotenv (même format que l'application) : il n'est jamais exécuté comme du shell.
if [ -f .env ]; then
  eval "$(node -e '
    const cfg = require("dotenv").parse(require("fs").readFileSync(".env"));
    const q = (v) => "\x27" + String(v).split("\x27").join("\x27\\\x27\x27") + "\x27";
    for (const [k, v] of Object.entries(cfg)) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) || process.env[k] !== undefined) continue;
      console.log("export " + k + "=" + q(v));
    }
  ')"
fi
