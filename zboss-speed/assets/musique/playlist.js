// Radio de 2 Life : vrais titres d'artistes congolais.
// RÈGLE : un titre n'est joué que si « licence: true », c'est-à-dire après la signature d'un accord écrit
// avec l'artiste ou son label (droit d'auteur + droits voisins, et déclaration à la société de gestion collective).
// Tant que la liste est vide (ou sans licence), le jeu joue sa propre musique composée (rumba, ndombolo, soukous).
//
// Pour ajouter un titre : déposer le fichier MP3 dans assets/musique/ puis ajouter une ligne, par exemple :
//   { titre: "Titre du morceau", artiste: "Nom de l'artiste", fichier: "nom-du-fichier.mp3", licence: true, accord: "réf. contrat, date" },
//
// Webradio en direct (comme les radios de voiture dans les grands jeux) : ajouter l'adresse du flux audio (https) :
//   { titre: "Nom de la station", artiste: "Webradio", flux: "https://exemple.com/flux.mp3", licence: true, accord: "autorisation écrite de la radio, date" },
// Une webradio diffusée dans un jeu public est une rediffusion : il faut l'accord écrit de la station
// (et la redevance à la société de gestion des droits). Sans « licence: true », elle n'est pas jouée.
window.ZBOSS_PLAYLIST = [
];
