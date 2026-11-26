# Guide : test terrain de l'application Android (Phase 4)

*Guide d'entretien en français, pour 1 à 3 élevages (chèvres et/ou bovins) qui utilisent l'application sur leur vrai troupeau pendant 3 à 4 semaines, avant la version 0.1.0. Les notes de chaque visite vont dans `docs/research/AAAA-MM-JJ-<élevage-anonyme>.md` (mode B du skill `/farmer-interview`) : pas de nom, pas de numéro d'exploitation, pas de lieu précis.*

Deux visites :
1. **Visite 1 (environ 1 h 15) :** entretien sur les pratiques actuelles (30 min), installation et premiers pas (45 min).
2. **Visite 2, après 3 à 4 semaines (environ 1 h) :** retour d'usage, le registre PDF, la vitesse, la valeur et le prix.

Ce que le test doit trancher (voir les sources à la fin) :
- Un éleveur ou un vétérinaire accepte-t-il le **registre d'élevage en PDF** (question ouverte de la Phase 3) ?
- L'appli est-elle assez rapide **sur leur téléphone** (ADR 0007 : mesuré sur un téléphone haut de gamme seulement) ?
- Comment retrouvent-ils un animal : **numéro de travail**, boucle, **lecteur RFID** (quel modèle, quelle sortie) ?
- Le fichier d'**inventaire BDNI / EdE** qu'ils peuvent obtenir, pour l'import.
- **Qui saisit quoi**, sur combien de téléphones.
- Les points réglementaires « à vérifier » qu'un éleveur ou un vétérinaire peut éclairer (ce ne sont que des pistes : chaque réponse est à confirmer dans un texte officiel).

Règles pour l'enquêteur : demander ce qu'ils ont **fait** (« la dernière fois que… »), pas ce qu'ils feraient. Pas de question qui suggère la réponse (« Vous utiliseriez une appli qui… ? »). Laisser faire sans aider pendant la prise en main, noter où ils bloquent.

---

## Avant la visite 1

- [ ] Téléphone Android de l'éleveur (Android 7.0 ou plus récent, `minSdkVersion` 24). Pas d'iPhone pour l'instant : le dire dès la prise de rendez-vous.
- [ ] L'APK de test (`pnpm android:apk`), sur un ordinateur portable avec `adb`, ou à envoyer par lien.
- [ ] Demander à l'avance, si possible : **l'inventaire du troupeau** exporté de la BDNI ou de l'EdE (ou leur tableur), pour l'importer pendant la visite.
- [ ] Imprimante ou clé USB pour le registre PDF (visite 2).
- [ ] Préparer le consentement (ci-dessous).

### À dire à l'éleveur avant d'installer (consentement)
- C'est une **version de test**. Les données restent **sur leur téléphone** ; rien n'est envoyé ailleurs (pas encore de serveur).
- **Faire une sauvegarde chaque semaine** (Plus › Réglages › Sauvegarde › « Télécharger une sauvegarde complète ») et la garder hors du téléphone (mail, Drive, ordinateur). Désinstaller l'appli efface ses données.
- La version de test sera **remplacée** par celle du Play Store : il faudra alors restaurer une sauvegarde (le nom de l'appli dans le système changera), puis redéfinir les codes PIN, qui ne sont pas sauvegardés. Le registre papier ou leur outil actuel reste la référence légale pendant le test.
- Nos notes sont anonymes. Si l'éleveur nous envoie une sauvegarde pour un problème, elle contient les noms des personnes et contacts saisis : on la supprime après usage.

---

## Visite 1 — Partie A : pratiques actuelles (30 min)

### Contexte (2 min)
1. Combien d'animaux, quelles espèces, quelle production (lait, viande, mixte) ? Vente directe, laiterie, coopérative ?
2. Qui travaille sur l'élevage ? Qui note les choses (naissances, soins, ventes) ?

### Comment ils font aujourd'hui
3. **Montrez-moi comment vous avez noté la dernière naissance.** Où ? Quand (sur place, le soir, en fin de semaine) ? Combien de temps après ?
4. Et le **dernier traitement** ? Où est l'ordonnance ? Comment savez-vous quand le lait ou la viande peuvent repartir ?
5. Et la **dernière vente ou sortie** ? Qui a fait la déclaration à l'EdE / BDNI, comment, en combien de temps ?
6. Où est le **registre d'élevage** ? Papier, classeur, cahier, logiciel ? Montrez-le-moi (photo de la mise en page si l'éleveur accepte, sans les numéros).
7. Saisissez-vous la même chose **deux fois** (papier + site de l'EdE, tableur + logiciel de la laiterie…) ? Lesquelles ?
8. Utilisez-vous un logiciel ou une appli aujourd'hui (et l'avez-vous essayé puis abandonné) ? Combien payez-vous, pour quoi ?

### Retrouver un animal
9. **Bovins :** quel est le numéro de travail d'une vache, celui que vous dites et écrivez ? Toujours les 4 derniers chiffres du numéro national ?
10. **Chèvres :** comment appelez-vous une chèvre (numéro, nom, collier) ? Avez-vous encore des chèvres nées avant 2005 (anciennes boucles saumon) ?
11. Avez-vous un **lecteur RFID** (bâton) ? Quel modèle (marque, photo de l'étiquette) ? Est-il relié à un téléphone ou un ordinateur ? *Si oui, le tester à la partie B.*
12. Les boucles sont-elles lisibles dans le bâtiment (saleté, lumière) ?

### Contrôles et oublis
13. Racontez le **dernier contrôle** (DDecPP, laiterie, certification bio). Qu'a-t-on regardé ? Le registre papier a-t-il été signé ? Y a-t-il eu une remarque ?
14. Quelle est la **dernière chose oubliée** ou faite en retard (déclaration, rappel de vaccin, délai d'attente) ? Qu'est-ce que ça a coûté ?

### Le téléphone sur le terrain
15. Y a-t-il du réseau dans les bâtiments et les prés ? Utilisez-vous le téléphone avec des gants, sous la pluie ?
16. Combien de personnes utiliseraient l'appli ? Sur un seul téléphone partagé ou chacun le sien ?

---

## Visite 1 — Partie B : installation et premiers pas (45 min)

L'éleveur tient le téléphone. L'enquêteur observe et note **où il hésite**, sans aider sauf blocage de plus de 2 minutes.

1. **Installation :** autoriser l'installation d'applications inconnues, installer l'APK (ou par `adb install` en Wi-Fi, voir `docs/android.md`). Accepter les notifications.
2. **Configuration :** nom de l'élevage, numéro EDE, espèces, son prénom, code PIN s'il le souhaite (téléphone partagé ?).
3. **Import du troupeau** (Animaux › Importer depuis un tableur) avec leur fichier :
   - Quel fichier ont-ils pu obtenir (BDNI, EdE, laiterie, tableur maison) ? Colonnes, encodage, séparateur. **Demander une copie anonymisée** (numéros remplacés) pour écrire l'import `fr` (roadmap Phase 3).
   - Combien de lignes refusées, pourquoi ? L'aperçu est-il compréhensible ?
4. **Trouver un animal** de quatre façons : numéro de travail, boucle complète, **scan de la boucle à la caméra** (« Scanner la boucle », ou une photo si la caméra ne s'ouvre pas), lecteur RFID (s'ils en ont un, l'appairer en mode clavier Bluetooth). Noter **exactement** ce que le lecteur tape (15 chiffres ? espaces ? préfixe ?).
   - Scan de la boucle, sur 5 à 10 animaux dans le bâtiment : combien de lectures justes du premier coup, combien de secondes, quelles boucles échouent (sales, usées, courbes, à contre-jour) ? Comprennent-ils que le numéro lu remplit seulement la recherche ? Avec l'accord de l'éleveur, garder 2 ou 3 photos ratées pour améliorer la lecture.
5. **Noter un vrai événement du jour** (soin, pesée, naissance si c'est la saison), sans aide. Temps mis, erreurs, mots incompris.
6. **Sauvegarde :** faire la première ensemble et l'envoyer où ils le souhaitent.
7. Noter : **modèle du téléphone, version d'Android**, langue du téléphone.

Consigne pour les 3 à 4 semaines : « Notez dans l'appli ce que vous notez d'habitude, en plus de votre méthode actuelle. Quand quelque chose vous agace ou manque, faites une capture d'écran ou envoyez-moi un message. »

---

## Visite 2 — après 3 à 4 semaines (1 h)

### Usage réel (15 min)
1. Montrez-moi la **dernière chose notée** dans l'appli. Et la dernière chose que vous avez notée **ailleurs** plutôt que dans l'appli : pourquoi ?
2. Qu'avez-vous voulu noter sans y arriver ? Quel écran évitez-vous ?
3. Qui l'a utilisée (vous, un salarié, un associé, le vétérinaire) ? Sur quel téléphone ?
4. Les **rappels** (notifications à 8 h) : lesquels ont servi, lesquels étaient faux ou inutiles ?
5. Avez-vous fait des sauvegardes ? Avez-vous perdu des données, ou cru en avoir perdu ?

### Le registre d'élevage en PDF (20 min) — question ouverte de la Phase 3
Imprimer ensemble le registre (Plus › Registre et exports › « Télécharger le PDF à imprimer ») et le poser à côté du registre actuel.
6. Pourriez-vous le **classer** à la place de vos feuilles actuelles ? Qu'est-ce qui manque, qu'est-ce qui est de trop, qu'est-ce qui est dans le mauvais ordre ?
7. Un contrôleur l'accepterait-il, d'après vous ? A-t-on déjà accepté un registre imprimé depuis un logiciel chez vous ? *(Réponse = piste ; l'article 10 de l'arrêté du 5 juin 2000 permet la partie informatique avec une impression au moins trimestrielle.)*
8. Avec l'accord de l'éleveur, **montrer le PDF au vétérinaire** à sa prochaine visite (ou lui envoyer) : accepterait-il de signer la page des visites ? Sa remarque sur les traitements et les délais d'attente ?
9. Points réglementaires à faire préciser (pistes à vérifier ensuite dans les textes) :
   - **Bovins :** la naissance est-elle déclarée dans les 7 jours après la pose des boucles (27 jours au plus) ou dans les 21 jours ? Les veaux mort-nés sont-ils déclarés ? Quels codes d'entrée et de sortie utilisez-vous sur le registre (E, B, M, C, H, A…) ?
   - **Chèvres :** recevez-vous un recensement annuel à renvoyer ? Utilisez-vous des **lots de chevreaux** (boucle unique « dérogataire ») ?
   - **Délais d'attente :** la date de fin écrite par le vétérinaire est-elle le dernier jour d'attente, ou le premier jour où le lait peut repartir ?
   - Le vétérinaire sanitaire est-il le même que le vétérinaire habituel ?
   - Vos interlocuteurs disent-ils encore « EdE » ou un autre nom (« service des chambres ») ?

### Vitesse sur leur téléphone (5 min)
10. L'appli vous a-t-elle paru **lente** à un moment ? Lequel (ouverture, enregistrement, recherche, lecture de boucle par photo, export PDF) ? Avez-vous utilisé la photo de boucle pendant ces semaines, ou plutôt tapé le numéro ? Pourquoi ?
11. Mesure (avec `adb` en Wi-Fi, sans toucher aux données) : `adb shell am start -W -n com.alexicourieux.farmregister.app/.MainActivity` trois fois après `am force-stop`, et chronométrer l'enregistrement d'un soin. Noter le nombre d'animaux (écran Troupeau) et de saisies (Plus › Réglages › Données).
    **Ne jamais lancer `pnpm android:bench` ni `pnpm android:smoke` sur le téléphone d'un éleveur : ils effacent ou modifient ses données.**

### Valeur et prix (15 min)
12. Qu'est-ce qui vous a fait **gagner du temps** ? Qu'est-ce qui vous en a fait perdre ?
13. Si l'appli disparaissait demain, que regretteriez-vous ?
14. Pour quels outils ou services payez-vous aujourd'hui pour l'élevage (logiciel, contrôle laitier, GDS, vétérinaire, coopérative) ? Combien, et par mois, par an, par animal ?
15. La dernière fois que vous avez commencé à payer pour un outil : qu'est-ce qui vous a décidé ?
16. Aujourd'hui, qu'est-ce qui vous inquiète le plus : perdre le téléphone, saisir deux fois, oublier une déclaration, partager avec un salarié ou le vétérinaire ? *(Pour la sauvegarde en ligne, la synchronisation et la déclaration directe à la BDNI : Phases 5, 6 et 9 de la roadmap.)*

### Clôture
17. Voulez-vous continuer à l'utiliser ? Accepteriez-vous d'être recontacté pour la version suivante ?
18. Rappeler de garder la dernière sauvegarde, et comment passer à la version du Play Store plus tard.

---

## Sources des questions (pour l'enquêteur)
- Questions ouvertes du projet : `docs/vision.md` (pratiques actuelles, paiement, prix).
- Registre et délais : `docs/regulations/fr/register.md`, section « Open questions for a farmer or vet » ; numéro de travail et lecteurs RFID : `docs/regulations/fr/identification.md`.
- Import BDNI / EdE : `docs/roadmap.md`, Phase 3 (« we haven't seen the export formats »).
- Vitesse : `docs/adr/0007-native-app-storage.md`, section « Measurements » (Galaxy S24+ seulement).
- Ce qui reste de la Phase 4 : lecteurs BLE et OCR des boucles (modèles à identifier pendant ce test), comptes des stores, iOS.
