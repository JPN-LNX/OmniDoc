# OmniDoc

Application Android personnelle pour lire (et bientôt modifier) tous les documents courants : PDF, Word, LibreOffice, Excel, PowerPoint, texte. Hors ligne, sans compte, sans publicité, sans aucune permission.

## Installer l'app

1. Sur le téléphone, ouvrez la page **Releases** du dépôt et touchez le dernier fichier `OmniDoc-0.1.N.apk`.
2. Ouvrez le fichier téléchargé. La première fois, Android demande d'autoriser l'installation d'applis depuis cette source (navigateur ou Fichiers) : acceptez.
3. Pour mettre à jour, installez simplement l'APK plus récent par-dessus.

Chaque envoi de code sur `main` compile un nouvel APK automatiquement (onglet **Actions**).

## Ce que fait la version actuelle (lot 1)

- Ouvrir un fichier depuis l'app, ou depuis un mail, WhatsApp ou le gestionnaire de fichiers (« Ouvrir avec » et « Partager »).
- PDF : rendu fidèle, zoom par pincement et boutons, aller à une page, formulaires affichés, PDF protégés par mot de passe.
- Texte : .txt, .md, .csv, .json (mis en forme), .xml, .log.
- Recherche dans le document, avec résultats surlignés.
- Détection du format par le contenu du fichier ; message clair pour les formats pas encore gérés, avec « Ouvrir avec une autre app ».

Prochains lots : Word et LibreOffice Writer, tableurs, présentations, puis l'édition (texte, cellules, annotations et formulaires PDF) et l'export en PDF.

## Signature personnelle (recommandé)

Sans configuration, l'APK est signé avec une clé de secours conservée en cache par GitHub, qui peut disparaître : il faudrait alors désinstaller l'app avant de réinstaller. Pour une signature stable, ajoutez dans **Settings › Secrets and variables › Actions** :

| Secret | Contenu |
| --- | --- |
| `KEYSTORE_BASE64` | le fichier de clé `.jks`, encodé en base64 |
| `KEYSTORE_PASSWORD` | mot de passe du fichier de clé |
| `KEY_ALIAS` | nom de la clé |
| `KEY_PASSWORD` | mot de passe de la clé |

## Architecture

- `app/src/main/java/…/MainActivity.kt` : écran unique, réception des fichiers, WebView isolée et serveur local (`WebViewAssetLoader`). Le document est servi à la page à l'adresse interne `https://appassets.androidplatform.net/doc/…` sans être copié.
- `app/src/main/assets/viewer/` : interface et lecteurs (HTML, CSS, JavaScript).
  - `formats.js` : détection du format.
  - `pdf-viewer.js` : lecteur PDF fondé sur [PDF.js](https://github.com/mozilla/pdf.js) 4.10.38 (licence Apache 2.0, dans `vendor/pdfjs`).
  - `text-viewer.js` : lecteur de texte.

Compiler en local : Android Studio, ou `./gradlew assembleRelease` (JDK 17 et SDK Android requis).
