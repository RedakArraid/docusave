# Docusave

Docusave est une application web en français pour classer des documents personnels et professionnels, recevoir des copies de plusieurs expéditeurs et partager un fichier sans donner accès à son espace.

**Version pilote auto-hébergée.** Utilisez des fichiers fictifs pour les essais. Aucun service externe de signature, de collecte ou d’archivage certifié n’est connecté. Consultez le [comparatif et les choix fonctionnels](COMPARATIF.md).

## Démarrage avec Docker Compose

```sh
git clone https://github.com/RedakArraid/docusave.git
cd docusave
docker compose up --build -d
```

Ouvrir [Docusave en local](http://127.0.0.1:8000), puis choisir **Créer un compte**. Le serveur écoute sur la boucle locale de la machine hôte. Les liens générés en local ne fonctionnent que sur cette machine. Pour arrêter le service, lancer `docker compose down`. Conserver le volume nommé `vault`.

## Démarrage avec Python 3.12

Depuis le répertoire du projet, sous Linux ou macOS, exécuter les commandes suivantes.

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
python -m uvicorn app:app --no-access-log
```

Sous Windows, activer le même environnement avec `.venv\Scripts\Activate.ps1`. Le serveur reste accessible sur [127.0.0.1:8000](http://127.0.0.1:8000). Il crée automatiquement sa base et sa clé. Aucun mot de passe par défaut.

## Essai à deux comptes

1. Créer deux comptes dans deux profils de navigateur différents. Employer des adresses fictives pour ce test.
2. Dans le premier espace, importer un ou plusieurs PDF non protégés, JPEG ou PNG. Un fichier est limité à 15 Mo et un compte à 200 Mo, corbeille incluse. Le même contenu est refusé deux fois dans un compte.
3. Choisir un dossier et une date facultative. Les échéances passées ou dans les 30 jours apparaissent sur l’accueil. La recherche porte sur le nom, l’émetteur et la catégorie.
4. Dans le second espace, copier le code dans **Réceptions**. Ce code autorise des dépôts. Le renouveler si nécessaire.
5. Dans le premier, ouvrir le fichier, choisir **Envoyer une copie** puis coller le code. Dans le second, ouvrir la copie reçue et confirmer sa réception. Le premier compte voit l’état dans **Partages et envois**. Les deux copies sont indépendantes.
6. Pour un tiers sans compte, choisir **Créer un lien**, sélectionner 24 heures, 7 jours ou 30 jours et copier le lien immédiatement. Le premier téléchargement consomme le lien, même si le transfert est interrompu. Il est révocable avant utilisation.
7. Vérifier les favoris, la restauration, les 100 derniers événements et l’export ZIP dans **Mon compte**. Le ZIP contient les fichiers hors corbeille, sans le journal ni les métadonnées. Le conserver en lieu sûr.

## Architecture et exploitation

- `app.py` regroupe les routes FastAPI et les transactions SQLite. `static/` fournit l’interface HTML, CSS et JavaScript sans CDN. Une seule instance est prévue. Les imports et exports transitent en mémoire.
- Le serveur chiffre les fichiers avec AES-256-GCM et lie chaque contenu à l’identifiant du compte et du fichier. La clé locale `master.key` permet au serveur de déchiffrer les fichiers. Les noms, adresses, empreintes, codes de réception et journaux sont en clair dans SQLite. Une personne ayant accès à la base et à la clé peut lire les documents.
- Les mots de passe utilisent scrypt avec sel individuel. Les sessions durent huit heures, avec cookie HttpOnly et SameSite strict. Les jetons de partage sont stockés sous forme d’empreintes. Le changement de mot de passe invalide les sessions. L’inscription est libre et les e-mails ne sont pas vérifiés. Il n’existe pas de récupération par e-mail.
- `DOCUSAVE_DATA` désigne le répertoire des données, par défaut `data/`. Pour une sauvegarde cohérente, arrêter le service et sauvegarder le répertoire complet, y compris les fichiers SQLite annexes. Conserver la clé sous protection distincte et tester la restauration sur une instance isolée. Sa perte rend les contenus illisibles.
- La suppression d’un compte enlève ses fichiers et ses liens de la base active. Les copies et traces de transmission chez les correspondants et les sauvegardes peuvent subsister. Aucune purge périodique ni garantie d’effacement physique.
- Ne pas exposer cette version directement à Internet. Avant tout pilote distant, restreindre les inscriptions et l’accès réseau, terminer TLS sur un proxy de confiance, activer `DOCUSAVE_HTTPS=1` pour les cookies Secure, contrôler les limites de débit et de taille et isoler les analyses de fichiers. Le contrôle de format ne remplace pas un antivirus.
- Avant des données RH réelles, prévoir vérification d’identité, MFA, gestion séparée des clés, supervision, sauvegardes et tests de reprise, audit de sécurité, politique de conservation et analyse des obligations applicables. L’accusé de réception enregistre une action de compte. Il ne prouve ni l’identité ni la signature d’un contrat.

## Tests

```sh
python -m unittest -v
```

Les tests créent une base temporaire. Le test Chromium nécessite un serveur de test dédié sur le port 8765. Il crée un vrai compte et une image fictive sur cette instance.

```sh
python -m pip install playwright
python -m playwright install chromium
DOCUSAVE_DATA=demo python -m uvicorn app:app --port 8765 --no-access-log
# Dans un autre terminal avec le même environnement activé
python browser_test.py
```

[GitHub Actions](https://github.com/RedakArraid/docusave/actions) exécute les tests du serveur et le parcours Chromium à chaque push ou proposition de modification.
