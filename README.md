# Docusave

[![Tests Docusave](https://github.com/RedakArraid/docusave/actions/workflows/tests.yml/badge.svg)](https://github.com/RedakArraid/docusave/actions/workflows/tests.yml)

Application web française pour recevoir, classer, rechercher et partager des fichiers personnels ou RH. Les fonctions professionnelles sont activées selon la configuration et les droits du compte.

**Version de validation.** Utiliser des données fictives. Les tests des services externes utilisent des doublures. Un contrôle de configuration et un manifeste signé localement ne valent ni certification, ni audit de conformité indépendant, ni horodatage qualifié.

[Configuration et exploitation](EXPLOITATION.md) · [Comparatif fonctionnel](COMPARATIF.md) · [Tests](https://github.com/RedakArraid/docusave/actions)

## Déploiement privé et pays

Le [guide de lancement](LANCEMENT.md) détaille les profils CI et SN, l’inscription par SMS, les paiements Mobile Money, les portails administrateur et partenaire, les bénéficiaires et l’intégration facultative de [JIN](https://github.com/RedakArraid/jin-model). Pour une validation HTTPS locale avec des volumes jetables, utiliser `DOCUSAVE_MARKET=CI bash deploy/smoke.sh` depuis la racine du dépôt. Ne pas changer le pays d’un volume initialisé.

## Mobile et collecte automatique

- [Applications Android et iOS](mobile/README.md) et [compilations de validation](https://github.com/RedakArraid/docusave/actions/workflows/mobile.yml).
- [Dépôt automatique par API et transfert de pièces jointes](COLLECTE.md). Chaque source doit être autorisée par le titulaire du coffre.
- [Profil Côte d’Ivoire et pilote à Abidjan](COTE_D_IVOIRE.md). Pour activer les dossiers locaux et le fuseau d’Abidjan, définir `DOCUSAVE_MARKET=CI` dans `.env` avant le démarrage.

## Démarrer en local

Avec Docker Compose 2.24 ou plus récent, lancer les commandes suivantes.

```sh
git clone https://github.com/RedakArraid/docusave.git
cd docusave
docker compose up --build -d
```

Ouvrir [Docusave](http://127.0.0.1:8000), puis choisir **Créer un compte**. Aucun compte de démonstration ni mot de passe par défaut. L’application écoute sur l’interface locale de la machine hôte. Les liens créés sur cette adresse sont utilisables sur cette machine. Arrêter avec `docker compose down` et conserver le volume `vault`.

### Autre installation avec Python 3.12

Depuis le répertoire du projet, sous Linux ou macOS, exécuter les commandes suivantes.

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
python -m uvicorn app:app --no-access-log
```

Sous Windows, activer l’environnement avec `.venv\Scripts\Activate.ps1`. Pour l’OCR local, installer Poppler, Tesseract et les données linguistiques utilisées. Docker installe le français et l’anglais. Hors Docker, les variables sont lues dans l’environnement du processus et le moteur utilise l’anglais par défaut.

## Parcours à essayer

| Espace | Fonction |
| --- | --- |
| Vue d’ensemble | Ajouter des PDF non protégés, JPEG et PNG. Consulter les échéances passées ou dans les 30 jours. Limites initiales de 15 Mo par fichier et de 200 Mo par compte, corbeille incluse. |
| Mes documents | Classer, modifier les métadonnées, gérer les favoris, rechercher et restaurer. Le contenu identique est refusé dans un même compte. |
| Aperçu | Choisir **Reconnaître le texte** pour indexer localement une image ou les cinq premières pages d’un PDF. Rechercher ensuite deux caractères ou plus. |
| Réceptions | Transmettre un code renouvelable à un expéditeur de confiance. Une copie reçue reste indépendante de l’original. Confirmer la réception pour mettre à jour le suivi de l’expéditeur. |
| Partages et envois | Créer un lien révocable à usage unique de 24 heures, 7 jours ou 30 jours. Le téléchargement consomme le lien même si le transfert échoue ensuite. |
| Famille | Inviter un bénéficiaire, puis accorder ou révoquer chaque accès après acceptation. |
| Organismes | Donner un mandat de dépôt à un partenaire et suivre les pièces transmises. |
| Abonnements | Consulter le quota et les paiements. Les offres Mobile Money dépendent de la configuration du pays. |
| Administration | Attribuer une offre ou habiliter un organisme après validation du second facteur. |
| Mon compte | Activer le TOTP, conserver les huit codes de secours, vérifier l’e-mail, lancer une vérification d’identité, changer le mot de passe, exporter le ZIP ou supprimer le compte. |
| Portail employeur | Préparer un lot de 1 à 100 PDF distincts, vérifier le récapitulatif et confirmer avec le second facteur. Suivre les accusés de réception. |
| Signatures et archives | Suivre les demandes Dropbox Sign, importer le PDF terminé, exporter les archives contrôlées et télécharger un rapport signé. |

Les boutons dépendant de services absents sont masqués ou signalés. Les destinataires des partages par lien ne sont pas authentifiés. Une confirmation de réception ne signe aucun contrat. Les exports téléchargés sont en clair.

## Tests

```sh
python -m unittest -v
python -m pip install playwright
python -m playwright install chromium
DOCUSAVE_DATA=demo python -m uvicorn app:app --port 8765 --no-access-log
# Dans un autre terminal avec le même environnement
python browser_test.py
```

Le test navigateur crée un vrai compte fictif et un fichier dans l’instance de test. Lancer les tests sur une instance isolée. L’intégration continue installe les dépendances OCR, teste le serveur et Chromium, puis construit l’image Docker.

## Organisation

- `collection.py` gère le dépôt partenaire, le cycle IMAP et la liste mobile.
- `mobile/` contient le client Flutter partagé par Android et iOS.

- `app.py` expose l’application FastAPI et les ressources statiques.
- `core.py` gère comptes, sessions, fichiers, partage, export et SQLite.
- `security.py` regroupe migrations, TOTP, codes de secours et SMTP.
- `providers.py` regroupe S3, Stripe Identity, Dropbox Sign et l’OCR.
- `commercial.py` applique les contrôles d’accès et traite les opérations professionnelles.
- `audit.py` assure les contrôles locaux, la vérification hors ligne et la maintenance S3.
- `static/` fournit l’interface sans dépendance à un CDN.
