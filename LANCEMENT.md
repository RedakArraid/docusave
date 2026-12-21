# Secupapper par pays

## Déploiement HTTPS privé

La recette Docker n’utilise aucun compte prestataire. Le conteneur applicatif est connecté à un réseau interne, sans port publié. La passerelle Caddy présente un certificat local et écoute seulement sur l’interface de boucle locale. Aucun enregistrement DNS, hébergement ou paiement n’est créé.

```sh
# Tests jetables, chacun avec ses propres données
SECUPAPPER_MARKET=CI bash deploy/smoke.sh
SECUPAPPER_MARKET=SN bash deploy/smoke.sh

# Instance de validation persistante, sur ce poste uniquement
SECUPAPPER_MARKET=CI docker compose -p secupapper-ci -f deploy/compose.yaml up --build -d
docker compose -p secupapper-ci -f deploy/compose.yaml cp gateway:/data/caddy/pki/authorities/local/root.crt ./secupapper-local.crt
curl --cacert ./secupapper-local.crt https://localhost:8443/api/country
docker compose -p secupapper-ci -f deploy/compose.yaml down
```

Le test éphémère vérifie la chaîne de confiance, le profil local, la création de compte, le cookie Secure et HttpOnly, la session mobile et sa révocation. Seuls ses volumes temporaires sont supprimés. Le certificat de validation est privé au projet. Ne distribuez pas sa clé. Cette instance ne rend pas les applications accessibles depuis un téléphone externe.

## Ouvrir un autre pays

Secupapper utilise **une instance par pays**. Le même code sert les profils CI et SN avec des bases, clés, espaces de stockage et habilitations distincts. Il n’existe pas de transfert automatique de comptes entre instances.

1. Copier un profil dans [countries.json](countries.json) ou utiliser `COUNTRY_CONFIG` pour un catalogue externe monté en lecture seule. La clé doit être un code pays en majuscules. Le profil DEFAULT reste disponible sans pays configuré.
2. Renseigner libellé, locale, fuseau IANA, préfixe international, expression du numéro national, devise, dossiers et portefeuilles. Les offres associent un prix en unités de la devise à un quota en Mio. L’interface de cette version reste en français.
3. Laisser `sms` et `checkout` à `null` tant que les contrats locaux ne sont pas validés. Les adaptateurs disponibles sont `twilio` et `cinetpay`. Un autre fournisseur nécessitera un adaptateur et ses tests.
4. Utiliser un nouveau projet Compose et un nouveau volume. Par exemple, choisir `SECUPAPPER_MARKET=SN LOCAL_PORT=8444 docker compose -p secupapper-sn -f deploy/compose.yaml up --build -d`. Ne jamais changer le pays d’un volume initialisé. Le premier démarrage de cette version inscrit le pays dans la base historique, donc valider le profil avant migration et conserver une sauvegarde.
5. Contrôler les obligations de chaque pays, les transferts, les paiements, les opérateurs et la compatibilité des pièces. Exécuter les tests avec le profil retenu.

Le profil SN est une démonstration de configuration, sans accord marchand, SMS ni offre payante. Les tarifs CI proposés sont des valeurs de validation à confirmer. Un quota commercial ne garantit pas la capacité physique. Mesurer les coûts de stockage, de sauvegarde et d’export avant toute vente.

## Paramétrer les services facultatifs

La recette privée ne charge aucun secret externe. Sur un environnement séparé autorisé à joindre les services concernés, injecter les variables du modèle [.env.example](.env.example). Utiliser des secrets distincts par pays. Ne jamais les incorporer au client Flutter ou au JavaScript.

| Service | Variables et comportement |
| --- | --- |
| Téléphone | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` et `TWILIO_VERIFY_SID` pour [Twilio Verify](https://www.twilio.com/docs/verify/api/verification-check). Le numéro est au format international. Le profil CI accepte +225 suivi de dix chiffres mobiles commençant par 01, 05 ou 07. L’inscription exige un code approuvé. La connexion utilise ensuite le mot de passe et, si activé, le TOTP. Ne pas compter sur la récupération par e-mail pour un compte téléphone. |
| Paiement | `CINETPAY_API_KEY`, `CINETPAY_SITE_ID` et `PUBLIC_URL` en HTTPS. Le guichet [CinetPay](https://cinetpay.com/pricing) reçoit une demande MOBILE_MONEY. Les réseaux effectivement affichés dépendent du contrat marchand. Le serveur fixe le montant et la devise et interroge le prestataire avant activation. |
| Administration | `ADMIN_EMAILS` contient des comptes nominatifs séparés par des virgules. Chaque administrateur doit confirmer son e-mail et activer le TOTP. Les changements d’offre et d’habilitation demandent un nouveau code et produisent une entrée de journal. Confirmer les mandats avant d’habiliter une organisation. |
| JIN | Définir `JIN_URL` avec l’origine HTTPS du service, sans `/api`, et `JIN_EXTRACT_TOKEN` avec un jeton de service réservé à l’extraction. L’appel est déclenché par le titulaire et confirmé pour chaque PDF. Les secrets ne quittent pas le serveur Secupapper vers le navigateur. |

### Paiements et abonnements

Une période dure 30 jours. Une prolongation dans la même offre ajoute 30 jours à la date d’échéance. Le changement de formule par l’utilisateur s’effectue après expiration. Aucun prélèvement récurrent. Le plan Famille augmente le quota du propriétaire. La délégation familiale de base est indépendante du plan et n’agrège pas les quotas des membres.

La notification `/api/pay/notify` ne sert que de signal. Le serveur redemande le statut au guichet avec ses propres identifiants. Le retour navigateur ne crédite rien. Le bouton **Vérifier** relance le rapprochement. Les contrôles portent sur le statut, le montant, la devise et la référence demandée. La base empêche un double crédit. Rapprocher les refus, impayés, remboursements et conflits d’offre manuellement. Aucun remboursement automatique. Valider le protocole et les quatre moyens de paiement sur le compte marchand avant toute ouverture.

### Famille et organismes

- Inviter un proche par son code de réception. Il doit accepter. Seuls les fichiers explicitement accordés sont lisibles. Le retrait, la mise à la corbeille ou la suppression du lien révoque les accès futurs. Les copies déjà téléchargées ne peuvent pas être reprises.
- Une organisation habilitée doit garder un e-mail vérifié et le TOTP. Le particulier choisit l’organisme et le dossier, puis le partenaire accepte le mandat. Le partenaire peut déposer et consulter son historique. Il ne voit pas le coffre du client. Une référence identique ne crée pas de doublon. Une référence réutilisée avec un contenu différent est refusée.
- Les rôles d’employeur, d’administrateur et de partenaire sont séparés. Une habilitation dans Secupapper ne vaut ni contrat ni agrément. La distribution massive de paie conserve ses propres exigences.

### Analyse documentaire JIN

Le contrat de [jin-model](https://github.com/RedakArraid/jin-model) est consulté via `POST /api/extract?view=clean` avec un fichier PDF. Secupapper attend [jin-clean-extraction-v3](https://github.com/RedakArraid/jin-model/blob/main/jin_runtime/schemas/jin-clean-extraction-v3.schema.json). Il vérifie l’empreinte lorsqu’elle est fournie et limite la vue à quelques champs de commande, devis, dates et totaux. Seul le nom validé par la personne est sauvegardé. Aucun appel de feedback, d’annotation ou d’entraînement. Vérifier la rétention et l’hébergement du service JIN avant sa configuration.

La qualité métier doit être mesurée sur des exemples autorisés et représentatifs de chaque pays avant de classer automatiquement des bulletins, quittances ou factures. Le moteur OCR local reste accessible indépendamment du connecteur.

## Critères avant production

Les parcours de paiement, SMS et JIN sont testés sur des réponses simulées. Les applications mobiles requièrent des essais sur appareils physiques, notamment pour le cadrage, le trousseau, les fichiers temporaires du scanner et la lecture hors réseau. Le serveur SQLite reste mono-instance. La recette ne couvre pas la haute disponibilité, les tests de charge, les contrats prestataires, le contrôle d’identité de chaque partenaire ni les audits réglementaires.
