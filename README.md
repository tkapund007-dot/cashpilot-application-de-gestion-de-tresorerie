# CashPilot — Gestion de trésorerie

Application web de gestion de caisse et de trésorerie, en français : caisses multidevises (USD, CDF, EUR), comptes bancaires, prêts et créances, justificatifs, clôture journalière avec billetage, rapports PDF, Excel et Word, journal d'audit complet.

Toutes les données sont stockées **sur votre serveur**, dans une base PostgreSQL. Aucune donnée financière n'est transmise à un service externe et aucun lien public n'est créé.

---

## 1. Installation

### Prérequis
- Node.js 20 ou plus récent (testé avec Node.js 22).
- Facultatif : un serveur PostgreSQL 14+ (ou Supabase, Neon, Azure Database…). Sans lui, CashPilot utilise une base PostgreSQL embarquée (PGlite), stockée dans `./data/pgdata`.

### Démarrage rapide (poste ou serveur unique)
```bash
npm install
```
```bash
npm run build
```
```bash
npm start
```
Ouvrez ensuite http://localhost:3000. Au premier lancement, l'écran d'installation crée le **compte administrateur**, l'espace de travail réel et, si la case est cochée, l'**espace de démonstration** (scénario des 15 et 16 décembre 2026).

Pour le développement : `npm run dev`.

### Variables d'environnement (fichier `.env.local` ou environnement du service)

| Variable | Rôle | Défaut |
|---|---|---|
| `DATABASE_URL` | Connexion PostgreSQL, par exemple `postgres://user:pass@hote:5432/cashpilot?sslmode=require`. Sans elle, la base embarquée est utilisée. | base embarquée |
| `CASHPILOT_MASTER_KEY` | Clé maîtresse de chiffrement, 64 caractères hexadécimaux (32 octets). Générez-la avec `openssl rand -hex 32`. | fichier `data/master.key`, créé automatiquement |
| `CASHPILOT_DATA_DIR` | Dossier des données : base embarquée, justificatifs chiffrés, sauvegardes. | `./data` |
| `ENFORCE_HTTPS` | `true` active l'en-tête HSTS ; à utiliser derrière HTTPS. | `false` |
| `COOKIE_SECURE` | En production (`npm start`), le cookie de session est marqué `Secure` : il ne fonctionne qu'en HTTPS ou sur `localhost`. `false` permet un essai temporaire en HTTP sur le réseau local (déconseillé en usage réel). | `Secure` actif |
| `APP_TIMEZONE` | Fuseau horaire des opérations. | `Africa/Kinshasa` |
| `SESSION_IDLE_MINUTES` | Expiration d'une session inactive (côté serveur). | `30` |

> **Important** : la clé maîtresse protège les justificatifs, les numéros de compte et les sauvegardes. Si vous la perdez, ces données sont **illisibles**. Conservez-en une copie hors du serveur, séparément des sauvegardes.

### Scripts d'exploitation
```bash
npm run db:init
```
Crée ou met à jour le schéma. Le script est idempotent ; le schéma est aussi appliqué automatiquement au démarrage. Le script SQL complet se trouve dans `db/schema.sql`.

```bash
npm run seed:demo -- admin@exemple.cd
```
Crée un espace de démonstration supplémentaire pour cet administrateur.

```bash
npm run backup
```
Écrit une sauvegarde chiffrée de chaque espace dans `data/backups`, conservée 30 jours. À planifier quotidiennement (cron, Planificateur de tâches).

> Avec la base embarquée, une seule application peut ouvrir la base à la fois : arrêtez le serveur avant d'utiliser ces scripts, ou passez à PostgreSQL. Pendant que le serveur tourne, une sauvegarde automatique est faite une fois par jour à la première requête, et elle peut être lancée depuis Paramètres > Sauvegardes.

### Tests automatisés
```bash
npm test
```
Le test vérifie notamment :
- le scénario obligatoire : 374 000 = 320 000 + 23 000 + 6 200 + 24 800, solde physique 8 800 et report au lendemain ;
- les corrections rétroactives, avec recalcul et trace ;
- les remboursements partiels de prêts et les régularisations ;
- les transferts internes, y compris USD → CDF avec taux ;
- les dépôts sur des comptes de tiers ;
- la clôture avec écart, la confirmation obligatoire, le verrouillage de la période et la réouverture ;
- l'interdiction de supprimer une opération validée ;
- la détection des doublons ;
- l'analyse du texte libre ;
- la sauvegarde chiffrée et la restauration à l'identique.

---

## 2. Éléments demandant une configuration externe avant un usage réel

| Élément | Pourquoi | Action |
|---|---|---|
| **HTTPS** | Les mots de passe et les données ne doivent jamais circuler en clair. | Placer CashPilot derrière un proxy inverse avec certificat (Nginx, Caddy, IIS, Cloudflare Tunnel…), puis définir `ENFORCE_HTTPS=true`. |
| **Base PostgreSQL de production** | La base embarquée convient à un seul poste ou serveur. Pour plusieurs utilisateurs, ou pour des sauvegardes gérées, une base PostgreSQL managée est préférable. | Créer la base, définir `DATABASE_URL` avec `sslmode=require`, puis lancer `npm run db:init`. |
| **Clé maîtresse** | Elle est générée automatiquement dans `data/master.key` si elle est absente. | En production, la fournir par `CASHPILOT_MASTER_KEY`, depuis un coffre de secrets, et la sauvegarder hors du serveur. |
| **Sauvegardes hors site** | Les sauvegardes automatiques restent sur le serveur. | Copier régulièrement `data/backups` (ou le fichier téléchargé `.cpbak`) vers un support externe. Tester la restauration depuis Paramètres > Sauvegardes : elle se fait dans un nouvel espace, sans risque. |
| **Chiffrement du disque** | La base n'est pas chiffrée au repos par l'application ; seuls les justificatifs, les numéros de compte et les sauvegardes le sont. | Activer le chiffrement du disque du serveur (BitLocker, LUKS) ou celui du service PostgreSQL managé. |
| **Saisie vocale** | Elle utilise le moteur de reconnaissance vocale du navigateur (Chrome, Edge), qui peut transmettre l'audio à l'éditeur du navigateur. | Facultatif. À n'utiliser qu'avec votre accord ; sinon, utiliser la saisie au clavier. L'analyse du texte, elle, est toujours locale. |
| **Envoi WhatsApp** | Aucun envoi automatique : le résumé est copié dans le presse-papiers. | Coller le résumé dans WhatsApp. |
| **Application mobile (PWA)** | L'installation sur l'écran d'accueil exige HTTPS. | Une fois HTTPS en place, utiliser « Ajouter à l'écran d'accueil » dans le navigateur du téléphone. |

---

## 3. Guide d'utilisation

### Profils
- **Administrateur** : tous les droits (paramètres, utilisateurs, comptes, sauvegardes).
- **Gestionnaire de caisse** : saisie, clôture journalière, exports.
- **Validateur** : validation des opérations en attente, clôture, réouverture, exports.
- **Consultation uniquement** : lecture.

La **double validation** (Paramètres > Général) place en attente les opérations saisies par un profil sans droit de validation. Une opération en attente n'a aucun effet sur le solde validé.

### Saisir une opération
Utilisez le bouton **« + Nouvelle opération »**, toujours visible en bas à droite sur mobile. Quatre modes de saisie existent :
1. **Formulaire** : les champs s'adaptent au type d'opération (entrées, sorties, opérations particulières). Le numéro (TRX-AAAA-000001) est attribué automatiquement. Après l'enregistrement, vous pouvez joindre une photo ou un PDF, dupliquer l'opération ou la rendre récurrente.
2. **Saisie multiple** : plusieurs lignes enregistrées en une fois. L'enregistrement est atomique : tout ou rien.
3. **Texte libre / voix** : par exemple « J'ai payé 500 USD pour les frais médicaux de Monsieur X ». L'analyse est locale. Un aperçu signale les ambiguïtés et les doublons, puis vous validez globalement.
4. **Import Excel/CSV** : téléchargez le modèle, importez le fichier, contrôlez l'aperçu, puis importez.

Un **doublon potentiel** (même date, type, montant, devise et bénéficiaire) déclenche toujours une demande de confirmation.

### Règles de calcul appliquées
- Le solde d'ouverture n'est jamais compté comme une entrée.
- Un dépôt bancaire diminue la caisse et augmente le compte bancaire suivi. S'il est fait sur le compte d'un tiers, il n'augmente aucun de vos avoirs.
- Un transfert interne n'est jamais une dépense.
- Un prêt crée une créance. Son remboursement diminue la créance et n'est pas un revenu.
- Un don est une dépense définitive.
- Un manquant est présenté séparément et n'est jamais déduit deux fois.
- Les devises ne sont jamais additionnées directement : toute consolidation utilise un taux daté saisi dans Gestion des caisses.
- Toute correction exige un motif. L'ancienne et la nouvelle valeur sont conservées, et les soldes postérieurs sont recalculés.
- Une opération validée n'est jamais supprimée. Elle peut être **annulée** avec un motif et reste consultable dans les archives. La base de données elle-même interdit la suppression.

### Clôturer la journée (Rapprochement de caisse)
1. Choisir la caisse et la journée.
2. Saisir le **billetage** (100, 50, 20, 10, 5, 2, 1 USD ; coupures CDF et EUR paramétrables) ou le montant total compté.
3. En cas d'écart, choisir le traitement : manquant, excédent, erreur de saisie, opération non enregistrée ou vérification en cours, et l'expliquer. Un manquant ou un excédent n'est enregistré qu'après **confirmation explicite**.
4. Le solde de clôture devient le solde d'ouverture du lendemain. Une journée clôturée ne peut plus être modifiée sans **réouverture motivée** par un validateur ou un administrateur.

### Banques
- Chaque compte affiche les dépôts, les retraits et le solde théorique.
- Un solde n'est **confirmé** qu'après la saisie d'un relevé. Sans écart, les dépôts antérieurs sont marqués confirmés.
- Les dépôts non confirmés après N jours déclenchent une alerte.

### Rapports
Le module produit cinq rapports : synthétique, détaillé, note à la hiérarchie, résumé WhatsApp et rapport périodique avec comparaison à la période précédente.
- Ils sont exportables en PDF A4, Excel (avec formules), Word et texte, et imprimables.
- L'en-tête, le logo, le rédacteur, le destinataire, le pied de page et la signature se règlent dans Paramètres > Rapports.
- Les rapports proviennent exclusivement des opérations **validées**. Les observations et la conclusion de la note à la hiérarchie sont rédigées par vous ; CashPilot n'ajoute que des constats chiffrés.
- Chaque export est journalisé avec son empreinte SHA-256.

### Confidentialité
- Le bouton **Masquer** cache tous les montants à l'écran.
- L'icône cadenas verrouille l'écran ; le verrouillage est aussi automatique après N minutes d'inactivité.
- La double authentification TOTP s'active dans Paramètres > Sécurité.
- Le compte est bloqué après 5 échecs de connexion.

---

## 4. Architecture

| Couche | Technologies |
|---|---|
| Interface | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS, Recharts, icônes Lucide, police Inter. PWA : manifeste et service worker, qui ne met jamais les données en cache. |
| API | Routes Next.js (`src/app/api`), sessions par cookie HttpOnly et SameSite=Strict, contrôle d'origine (CSRF), permissions par rôle, chaque modification dans une transaction SQL. |
| Moteur | `src/lib/engine.ts` : écritures en partie double par devise, montants en centimes entiers (BigInt), arrondi bancaire. |
| Base | PostgreSQL (`db/schema.sql`) : déclencheurs d'équilibre des écritures, interdiction de supprimer une opération validée, journal d'audit en ajout seul. |
| Exports | pdfkit (PDF), ExcelJS (XLSX avec formules), docx (Word), JSZip (dossier de justificatifs). |
| Sécurité | scrypt (mots de passe), TOTP RFC 6238, AES-256-GCM (pièces jointes, numéros de compte, sauvegardes), en-têtes CSP et X-Frame-Options. |

Arborescence principale :
```
db/schema.sql                 Script de base de données (tables, contraintes, déclencheurs, rôles)
scripts/                      db-init, seed-demo, backup
src/lib/                      moteur, argent, dates, sécurité, accès base, analyse du texte
src/lib/services/             opérations, caisses/banques, prêts, clôtures, justificatifs, sauvegardes, authentification, démo
src/lib/reports/              données des rapports et rendus PDF / Excel / Word / HTML / texte
src/app/(app)/                pages de l'application
src/app/api/                  API
tests/                        tests automatisés (vitest)
```
