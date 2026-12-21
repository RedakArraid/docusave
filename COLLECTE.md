# Collecte automatique

Secupapper reçoit des PDF non protégés et des fichiers PNG ou JPEG. Le transfert s’effectue par pièce jointe ou par dépôt HTTPS. Un organisme qui publie uniquement un lien vers un espace connecté nécessite un connecteur autorisé distinct. Secupapper ne visite pas ces liens et ne demande jamais les mots de passe des portails personnels.

## Configurer depuis le site

1. Dans **Collecte automatique**, sélectionner **Ajouter une source**. Donner un nom reconnaissable à l’émetteur et choisir le dossier de destination.
2. Choisir le mode de réception et autoriser la collecte. Une source est dédiée à un seul coffre et à un dossier.
3. Copier immédiatement le secret. Pour l’e-mail, créer une règle de transfert limitée aux messages souhaités. Pour l’API, transmettre la clé au partenaire par un canal confidentiel. Ne jamais la mettre dans une URL ni dans le code source.
4. Faire envoyer une pièce fictive, actualiser la page et vérifier son classement. Le bouton **Suspendre** stoppe les réceptions, **Renouveler l’accès** invalide le précédent secret et **Révoquer** supprime la source. Les documents déjà importés restent disponibles.

Chaque compte dispose de 25 sources au maximum. Le secret brut est affiché une seule fois. La base en conserve l’empreinte. Une personne disposant de la clé ou de l’adresse peut déposer un fichier. Le nom de la source est choisi par l’utilisateur et ne prouve pas l’identité de l’émetteur. Les dépôts ne donnent aucun droit de lecture ni de signature.

## API partenaire

Un partenaire doit émettre une requête par fichier, avec une taille connue et un corps binaire brut de 15 Mio au maximum. Les redirections sont à proscrire. Voici un exemple d’intégration Python à appeler lors de l’émission d’un justificatif fictif. Injecter l’origine HTTPS de confiance et le jeton à partir du gestionnaire de secrets du partenaire.

```python
import os
from pathlib import Path
from urllib.parse import quote
import httpx

piece = Path("facture-test.pdf")
origin = os.environ["SECUPAPPER_URL"].rstrip("/")
if not origin.startswith("https://"):
    raise ValueError("HTTPS requis")
response = httpx.post(
    origin + "/api/deposit",
    headers={
        "Authorization": "Bearer " + os.environ["SECUPAPPER_DEPOSIT_TOKEN"],
        "X-Secupapper": "1",
        "X-Filename": quote(piece.name, safe=""),
        "Content-Type": "application/octet-stream",
    },
    content=piece.read_bytes(),
    timeout=45,
    follow_redirects=False,
)
response.raise_for_status()
```

| Réponse | Action du partenaire |
| --- | --- |
| 202 | Considérer le dépôt comme accepté. Un contenu identique déjà reçu n’est pas dupliqué. Aucun identifiant de document n’est retourné. |
| 400, 413 | Contrôler le contenu, le nom, la taille et la capacité du coffre. |
| 403 | Arrêter les tentatives et faire vérifier la clé, la suspension et les en-têtes. |
| 5xx, interruption | Réessayer avec temporisation et conserver une trace locale sans secret. |

Une nouvelle transmission de contenu identique à travers la même source reste ignorée même après suppression définitive du fichier. La révocation supprime aussi l’historique de déduplication propre à cette source.

## Relais IMAP réservé à Secupapper

Désactivé par défaut. Utiliser une boîte technique distincte, jamais une boîte personnelle. Le relais doit accepter les alias aléatoires `ds-<48 caractères hexadécimaux>@sous-domaine` et les acheminer vers cette boîte. Il doit **supprimer tout en-tête Delivered-To fourni par l’expéditeur**, puis écrire un seul Delivered-To avec le véritable destinataire d’enveloppe. Un message à plusieurs destinataires doit être séparé en copies par enveloppe. Si cette propriété n’est pas garantie, laisser le mode e-mail désactivé.

Configurer `COLLECT_DOMAIN`, `COLLECT_IMAP_HOST`, `COLLECT_IMAP_USER` et `COLLECT_IMAP_PASSWORD` dans un environnement protégé. Le port TLS est 993 par défaut. `COLLECT_INTERVAL` vaut 300 secondes par défaut et ne peut pas réduire le délai sous 60 secondes. Redémarrer une seule instance du serveur. Aucun compte de messagerie externe n’est créé par le code.

Le serveur ouvre INBOX en lecture seule et suit UIDVALIDITY et le dernier UID par boîte. Il traite jusqu’à 50 messages par cycle, 22 Mio par message et dix pièces jointes explicites par message. Les contenus intégrés, archives compressées et messages trop volumineux ne sont pas importés. La première synchronisation parcourt les messages déjà présents. Les échecs transitoires du stockage interrompent le cycle et la lecture reprend au prochain passage. Les messages reçus pendant une suspension puis déjà parcourus ne sont pas rejoués. Faire renvoyer les pièces rejetées ou manquées.

La boîte d’entrée conserve une copie des messages indépendamment de Secupapper. Définir sa politique d’effacement, son filtrage antispam et antivirus et son contrôle d’accès avant ouverture. Configurer également une limitation de débit et de taille au proxy. Ne journaliser ni les en-têtes d’autorisation ni les alias. Effectuer un test de bout en bout avec deux coffres fictifs avant tout pilote.
