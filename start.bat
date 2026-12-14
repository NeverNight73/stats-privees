@echo off
chcp 65001 >nul
title Statistique Reseaux
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Node.js est introuvable sur cet ordinateur.
  echo  Installe la version LTS depuis https://nodejs.org puis relance ce fichier.
  echo.
  pause
  exit /b 1
)
echo.
echo  Statistique Reseaux demarre... le navigateur va s'ouvrir.
echo  Laisse cette fenetre ouverte : la fermer arrete l'app et l'actualisation automatique.
echo.
node server.js --open
echo.
pause
