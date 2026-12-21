# Secupapper mobile

Client Flutter en français pour Android et iOS. Le serveur Secupapper doit exposer `/api/mobile` sur une origine HTTPS sans préfixe de chemin. Les cookies de session restent en mémoire. Le client ne désactive pas la validation des certificats.

## Lancer

Utiliser Flutter 3.44.0, Python 3, Bash, le SDK Android et Java 17. Sur macOS, ajouter Xcode et les outils iOS pour les cibles Apple.

```sh
cd mobile
bash prepare.sh
flutter analyze lib test
flutter test
flutter run --dart-define=SECUPAPPER_URL=https://coffre.exemple.ci
```

Le script crée les enveloppes Android et iOS depuis les modèles du SDK et déclare Internet, la caméra et les autorisations iOS. Il préserve les répertoires natifs existants. L’origine d’exemple est à remplacer par le serveur de confiance avant tout essai. Aucun serveur public n’est fourni.

## Parcours et limites

- Créer un compte ou se connecter avec son second facteur. Pour le paramétrage initial du TOTP et des sources de collecte, ouvrir le site web.
- La liste est chargée sans télécharger les fichiers. Recherche et favoris utilisent cette liste en mémoire. Tirer vers le bas pour actualiser.
- Choisir une catégorie et importer un fichier ou photographier un justificatif. La photo est redimensionnée pour limiter le trafic. Conserver l’original si sa qualité importe.
- Si le transfert est interrompu, réessayer pendant la même session. Un seul envoi reste en mémoire. Une fermeture complète, une déconnexion ou une expiration de session retire cette copie. Le coffre hors ligne persistant nécessite un enregistrement explicite de chaque document.
- Un appui sur le document permet d’enregistrer une copie, de générer un partage de 24 heures, de modifier les favoris, de confirmer la réception ou de placer le fichier dans la corbeille. Les téléchargements, le presse-papiers et les caches temporaires des sélecteurs relèvent du système de l’appareil.
- Dans Compte, consulter les collecteurs et suspendre ou reprendre la réception. La gestion avancée, la restauration et l’effacement du compte sont disponibles sur le web.

## Distribution

[GitHub Actions](https://github.com/RedakArraid/secupapper/actions/workflows/mobile.yml) prépare un APK de débogage, une application pour simulateur iOS et une compilation iOS sans signature. Les artefacts comprennent le verrou des dépendances résolues. Le simulateur peut installer le dossier Runner.app décompressé avec `xcrun simctl install booted Runner.app` sur un environnement compatible.

Aucune clé de publication ni aucun certificat Apple dans le dépôt. Avant distribution publique, valider l’identifiant d’application de l’éditeur, les icônes de marque, la signature, les parcours de confidentialité et de suppression de compte, les appareils physiques et la documentation des boutiques. L’APK de débogage et le paquet iOS non signé ne sont pas des versions de production.

## Scanner et copies locales

Le scanner natif propose le cadrage de cinq pages au maximum et leur assemblage en PDF. Il peut nécessiter un téléchargement initial sur Android. La photo classique reste disponible. Les PDF sont envoyés au coffre, puis l’OCR local du serveur ou l’analyse JIN peuvent être lancés sur le web.

Pour conserver un fichier, ouvrir ses actions et choisir la copie chiffrée hors ligne. À la première copie, définir une phrase locale de 12 caractères minimum, distincte du mot de passe serveur. Depuis la connexion, indiquer exactement le même serveur et identifiant, puis choisir Mes copies hors connexion. La phrase et un secret du trousseau de l’appareil servent à dériver une clé par PBKDF2. Les données et métadonnées sont chiffrées par AES-GCM. La fermeture de session ne supprime pas les copies locales. Les effacer individuellement avant de céder le téléphone. La révocation distante ne peut pas effacer un appareil déconnecté. Aucune récupération en cas de perte de la phrase ou du secret local.

Inscription téléphonique facultative avec indicatif international, par exemple +225. Le code SMS est distinct du code TOTP de connexion. Les réglages de pays proviennent du serveur sélectionné. Les abonnements, espaces familiaux, comptes administrateurs et partenaires se gèrent sur le site.
