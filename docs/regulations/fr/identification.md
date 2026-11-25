# France: animal identification (cattle, goats)

Used by the `fr` module (`modules/fr/src/index.ts`): ID formats, work numbers, electronic IDs.

**Status:** summarised from official guidance found on 2026-11-25. Not yet checked line by line against the source documents, and not yet confirmed with a farmer or vet. Each point is marked *legal requirement*, *official guidance* or *common practice*.

## Cattle

| Point | Status | Source |
|---|---|---|
| The national ID is `FR` followed by 10 digits. The first 2 digits are the département of birth. | Official guidance | [Idele, RFID bovine leaflet](https://idele.fr/fileadmin/medias/Images/ITA-identification/Plaquette_RFID_bovine_bd.pdf); [DGAL instruction 2018-51](https://info.agriculture.gouv.fr/boagri/instruction-2018-51/telechargement) |
| Two approved ear tags, one in each ear, with the same number. | Legal requirement (EU and French rules), to cite precisely | Same sources |
| An electronic tag holds the national number on 12 positions, right-aligned with two leading zeros, after the country code 250. | Official guidance | Idele leaflet |
| The **work number** (*numéro de travail*) is the last 4 digits of the national number. | Common practice, **to verify**. The DGAL instruction only describes 4-digit work numbers for Irish cattle. | DGAL instruction 2018-51 |

## Goats

| Point | Status | Source |
|---|---|---|
| Since July 2005: `FR` + a 6-digit marking code given by the EdE (linked to the holding) + a 5-digit order number, whose first digit can be the year. | Official guidance | [Tarn prefecture, goat identification leaflet](https://tarn.gouv.fr/contenu/telechargement/12153/121174/file/plaquetteidentificationcaprine.pdf); [Aube chamber of agriculture, goat leaflet 2021](https://aube.chambre-agriculture.fr/fileadmin/user_upload/Grand-Est/046_Inst_Aube/Interface/RUB_Elevage/Plaquette_eleveurs_caprins_2021_.pdf) |
| Electronic ID: `250` + the 11 digits padded to 12 with a leading zero (example `FR 123456 98765` = `250 0123456 98765`). | Official guidance | Aube leaflet |
| The work number is the 5-digit order number. | Official guidance | Tarn and Aube leaflets |
| Goats born before July 2005 (salmon tags): country code + 8-digit EdE number + 4- or 5-digit order number. | Official guidance | [Hauts-de-France chamber of agriculture](https://old-hautsdefrance.chambres-agriculture.fr/fileadmin/user_upload/Hauts-de-France/029_Inst-Hauts-de-France/Techniques-et-productions/Elevage/pdf_Identification_Caprine.pdf) |
| The register records the link between the electronic number and the visual number. | Official guidance, to cite precisely | Aube leaflet |

## Open questions for a farmer or vet

- Is the cattle work number always the last 4 digits? How do farmers write it on paper?
- Which RFID readers do goat farmers use, and what exactly do they output (15 digits, with or without spaces or a prefix)?
- How common are pre-2005 goats still in herds?
- Find the legal texts (arrêtés) behind each "legal requirement" above, on Légifrance.
