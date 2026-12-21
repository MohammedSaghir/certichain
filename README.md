# CertiChain

Mini-projet de technologie blockchain. Un établissement habilité génère et délivre un PDF. L’étudiant retrouve ses certificats par adresse et partage un lien. Le recruteur contrôle le fichier ou son empreinte, puis consulte son état.

## Démarrer

```sh
npm ci
npm run compile
npm test
npm run dev -- --port 4183
```

Ouvrir [CertiChain sur le port 4183](http://127.0.0.1:4183/). Le profil public utilise Ethereum Sepolia, réseau `11155111`. L’adresse du registre se trouve dans `public/deployment.json`. MetaMask est requis pour les écritures. La consultation et la vérification sont accessibles sans compte.

Pour une démonstration locale reproductible, exécuter `npm run demo` puis ouvrir [CertiChain local sur le port 4184](http://127.0.0.1:4184/). Ganache et la passerelle UnixFS démarrent ensemble. Le menu **Compte local** permet de choisir Établissement, Étudiant ou Recruteur. Les données locales restent en mémoire pendant l’exécution.

## Parcours de démonstration

1. Dans **Établissement**, renseigner le titulaire, l’intitulé, la date et l’adresse Ethereum de l’étudiant. Générer puis télécharger le PDF.
2. Épingler le PDF dans **Pinata → Files → Public**, saisir le CID et cliquer sur **Délivrer le certificat**. Dans la démonstration locale, utiliser **Envoyer le PDF**. L’interface accepte aussi une [URL d’envoi Pinata signée](https://docs.pinata.cloud/api-reference/endpoint/create-signed-upload-url).
3. Dans **Étudiant**, choisir **Utiliser mon compte** ou saisir l’adresse du destinataire puis cliquer sur **Consulter**. Télécharger le document ou ouvrir le lien partageable.
4. Dans **Vérification**, sélectionner le PDF et cliquer sur **Vérifier le PDF**. Vérifier aussi une copie dont le contenu a changé.
5. Dans **Établissement**, saisir l’empreinte et le motif, puis confirmer **Révoquer le certificat**. Recharger le lien de vérification pour afficher la révocation.

## Contrat et déploiement

- `contracts/CertiChain.sol` définit les habilitations, la délivrance, l’index des certificats par étudiant et la révocation. Le constructeur prend le nom du premier établissement et confie l’administration à l’adresse de déploiement.
- Dans Remix, compiler avec Solidity `0.8.20`, EVM `shanghai` et optimiseur à `200` passages. Sélectionner le fournisseur navigateur MetaMask sur Ethereum Sepolia. Saisir le nom de l’établissement au constructeur et confirmer le déploiement.
- Reporter l’adresse et l’identifiant réseau dans `public/deployment.json`. `npm run compile` régénère l’ABI.
- `src/certificate.js` génère le PDF et calcule son empreinte. `src/ipfs.js` transporte le PDF et contrôle les octets retournés par la passerelle. `src/app.js` gère les interactions avec le registre.
- `npm run build` produit le frontend statique dans `dist/`. `node scripts/sample.js` génère un spécimen pédagogique dans `demo/`.

Les PDF épinglés dans l’espace public de Pinata sont accessibles via leur CID. Cette démonstration utilise des identités fictives. La révocation change l’état du certificat dans le registre. Les copies déjà distribuées et le PDF IPFS restent accessibles.
