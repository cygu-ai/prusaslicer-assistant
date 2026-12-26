# Assistant IA pour PrusaSlicer 3

Un panneau de discussion à droite de PrusaSlicer. L'assistant voit le plateau, les objets et les réglages, et peut les modifier avec votre accord. Projet non officiel, sans lien avec Prusa Research.

## Fonctionnement

```
Panneau (C++, dans PrusaSlicer) → service local (Node) → agent ACP (Claude)
                                        ↓
                         serveur MCP officiel de PrusaSlicer
```

- PrusaSlicer 3 fournit déjà un serveur MCP pour les agents IA. L'assistant s'appuie sur lui.
- Le panneau ne fait qu'afficher la page du service. Il tient dans deux fichiers, et trois petits ajouts dans le code de PrusaSlicer.
- Le service demande votre accord avant chaque modification. L'agent n'a accès ni au terminal ni à vos fichiers, et ne reçoit jamais la clé MCP.

## Installation (Windows)

Il faut [Node.js](https://nodejs.org) 22 ou plus et un compte Claude déjà connecté dans Claude Code.

```powershell
npm ci
node src/main.mjs --register
```

Puis téléchargez PrusaSlicer avec le panneau dans les *Releases* de ce dépôt. Le programme n'est pas signé : Windows affiche un avertissement au premier lancement. Le bouton **IA** à droite, ou Ctrl+Maj+A, ouvre le panneau.

Avec le PrusaSlicer officiel, sans panneau : activez *Preferences → Services → Enable MCP server*, puis lancez `node src/main.mjs --open`.

## Nouvelles versions de PrusaSlicer

Chaque nuit, GitHub cherche une nouvelle version 3.x (bêtas comprises, alphas exclues), y ajoute le panneau, la compile, l'ouvre, vérifie le panneau et les outils, puis la publie. En cas d'échec, un ticket est créé et les versions précédentes restent disponibles. GitHub suspend cette recherche après 60 jours sans activité dans le dépôt ; il se relance depuis l'onglet *Actions*.

Vérifier la version ouverte sur votre PC :

```powershell
node src/selftest.mjs
```

## Licence

AGPL-3.0, comme PrusaSlicer. Les programmes publiés sont construits à partir de [prusa3d/PrusaSlicer](https://github.com/prusa3d/PrusaSlicer), à la version indiquée, modifié par `prusaslicer/apply.mjs`.
