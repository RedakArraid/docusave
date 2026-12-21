# Secupapper en Côte d’Ivoire

## Lancement proposé

Commencer à Abidjan avec quelques PME et leurs prestataires de paie. Le cas d’usage initial est précis. Une entreprise distribue les bulletins et les attestations, chaque salarié les retrouve dans son coffre et conserve son accès lorsqu’il change d’employeur. Les factures d’eau ou d’électricité, les reçus de scolarité et les justificatifs de cotisations donnent ensuite une raison de conserver le compte au quotidien.

Commercialiser d’abord la distribution auprès des entreprises, avec une tarification à tester en francs CFA (XOF) par salarié actif et un accès de base gratuit pour le particulier. Il s’agit d’une hypothèse commerciale. La facturation à l’entreprise reste à étudier. Les offres individuelles de 30 jours et le connecteur CinetPay sont disponibles, désactivés sans configuration marchande.

## Profil disponible

Définir `SECUPAPPER_MARKET=CI` puis recréer le service. Le fichier `.env.example` inclut ce profil. Les installations existantes sans cette variable gardent leurs catégories originales. Le profil est lié à la base dès le premier démarrage de cette version. Voir le [guide multi-pays](LANCEMENT.md).

- Interface française et calendrier web au fuseau Africa/Abidjan.
- Dossiers supplémentaires **Factures**, **Scolarité**, **Assurances** et **Cotisations**, disponibles aussi sur mobile.
- Liste mobile sans pièces jointes ni extraction OCR automatique. Filtre local sur les métadonnées chargées. Le téléchargement de chaque pièce est volontaire.
- Capture photo redimensionnée, scanner PDF, nouvelle tentative manuelle pendant la session après coupure et copies locales chiffrées sur demande.
- Compte personnel indépendant de l’employeur, avec adresse e-mail et authentification TOTP disponible. Inscription par numéro +225 et code SMS disponible avec Twilio Verify configuré.

## Sources de documents

| Cas d’usage | Première intégration | Condition d’extension |
| --- | --- | --- |
| Bulletins et attestations | Portail employeur ou API pour un émetteur habilité par le salarié | Confirmer l’identité et le mandat des entreprises, contrôler les rapprochements salarié-document. |
| Eau et électricité | Pièces jointes transférées ou dépôt manuel | Demander à la SODECI et à la CIE les conditions d’un partenariat et les interfaces autorisées. |
| Cotisations | Import de justificatifs déjà en possession du client | Étudier une intégration autorisée avec la CNPS. |
| Frais de scolarité | Reçus transférés par la famille ou l’établissement | Encadrer tout traitement de données concernant des mineurs avant lancement. |

Aucun accord ou accès direct aux systèmes de ces organismes n’est revendiqué. La collecte par e-mail ne récupère pas les documents protégés derrière une page de connexion.

## Vérifications préalables

Cartographier les flux et déterminer les formalités applicables avec l’Autorité de protection et un conseil ivoirien. La [notice officielle sur les demandes d’autorisation](https://www.autoritedeprotection.ci/docs/Notice%20explicative%20Comment%20formuler%20une%20demande%20autorisation%20V.1.2.pdf) mentionne notamment les traitements biométriques et les transferts vers un pays tiers. Consulter également la [notice sur les transferts](https://www.autoritedeprotection.ci/docs/Notice%20explicative%20Comment%20remplir%20la%20demande%20de%20transfert%20de%20donnees%20V.1.2.pdf).

1. Définir les responsabilités avec les employeurs, les durées, les modalités d’information, d’accès, de rectification et d’effacement. Distinguer les copies personnelles et les obligations de conservation de l’employeur.
2. Examiner l’emplacement de la base, des objets, des sauvegardes, du support, des e-mails et des sous-traitants de vérification ou de signature. Le profil CI ne choisit pas un hébergeur et ne garantit aucune résidence des données.
3. Vérifier l’éligibilité de l’entité ivoirienne et des pièces locales auprès du fournisseur d’identité. Le portail de distribution exige actuellement un statut Stripe Identity réel, un compte habilité, une adresse confirmée et le TOTP. Ne pas simuler ce statut en production.
4. Tester avec de faux documents et faire valider les exigences applicables avant de recevoir de vrais bulletins, pièces d’identité ou données bancaires.
5. Mesurer sur téléphones physiques le taux d’import réussi, la consommation de données, la reprise après interruption, la bonne attribution des bulletins et les demandes d’assistance. Toute erreur d’attribution doit suspendre le pilote le temps du diagnostic.

## Extension régionale

Conserver le socle technique et définir un profil distinct par pays pour les langues, les formats, les conditions d’hébergement, les règles de conservation et les fournisseurs admissibles. Tester les besoins de connexion sans e-mail et de paiement local avant de choisir un prestataire. Réexaminer les formalités pays par pays.
