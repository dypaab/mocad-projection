# MOCAD · Projection

Outil de projection pour les cultes du MOCAD. Il tourne dans le navigateur, sur un seul PC branché au projecteur.

- **Fenêtre de contrôle** (`index.html`) sur l'écran du PC : bibliothèque, aperçu, commandes.
- **Écran de projection** (`projection.html`) sur le projecteur, en plein écran.

Les deux fenêtres communiquent par `BroadcastChannel`. Les fichiers sont stockés dans le navigateur (IndexedDB), sur ce PC uniquement : rien n'est envoyé sur Internet.

## Fonctions

- PDF : chaque page devient une diapo (rendu avec pdf.js, inclus dans `lib/`).
- Images et vidéos du PC.
- Liens YouTube avec début et fin facultatifs. Commandes : lecture, pause, retour au début, position, volume.
- Diapos texte (annonces, versets). Une ligne `---` sépare plusieurs diapos.
- Écran noir, logo personnalisable.
- Raccourcis : `→`/`←` (ou télécommande de présentation), `Espace` lecture/pause, `B` noir, `L` logo.
- **Télécommande** (`remote.html`) : une tablette ou un téléphone pilote le PC (miniatures, suivant/précédent, noir, logo, lecture, volume). Liaison WebRTC via PeerJS ; le service gratuit 0.peerjs.com met seulement les appareils en contact. Activation et QR code : bouton « 📱 Télécommande » sur le PC.

## Mise en ligne (GitHub Pages)

1. Créer un dépôt public vide `mocad-projection` sur le compte `dypaab`.
2. Y envoyer tout le contenu de ce dossier (à la racine du dépôt).
3. *Settings → Pages → Build and deployment* : Source « Deploy from a branch », branche `main`, dossier `/ (root)`.
4. L'outil est en ligne à : https://dypaab.github.io/mocad-projection/

## Avant le premier culte

- Windows : `Win + P` → **Étendre**.
- Ouvrir le site dans **Chrome ou Edge**, toujours le même navigateur.
- Sortie audio de Windows = la sono.
- Ouvrir l'écran de projection, accepter l'autorisation « gérer les fenêtres sur tous vos écrans », cliquer une fois dessus (plein écran + son autorisé).

## Limites connues

- La fenêtre de contrôle et l'écran de projection doivent être ouverts sur le même PC (la tablette sert uniquement de télécommande).
- La télécommande demande Internet sur les deux appareils.
- YouTube demande Internet. Certaines vidéos interdisent la lecture hors de YouTube : l'outil l'indique.
- Effacer les données de navigation du navigateur efface la bibliothèque. Gardez vos fichiers d'origine.
- Vidéos : MP4 (H.264) ou WebM recommandés.
