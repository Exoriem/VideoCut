# VideoCut: szablon wersji przenośnej z oknem ładowania.
# tools/use-portable-template.js podstawia go w electron-builderze przed budowaniem.
!include "WinMessages.nsh"
!include "common.nsh"
!include "extractAppPackage.nsh"

CRCCheck off
WindowIcon Off
AutoCloseWindow True
RequestExecutionLevel ${REQUEST_EXECUTION_LEVEL}

!define C_BG "161616"
!define C_TRACK "3A3A3A"
!define C_ACCENT "2F7DE1"
!define C_FG "E2E2E2"
!define C_FG2 "B0B0B0"
!define WIN_W 460
!define WIN_H 190
!define BAR_X 28
!define BAR_Y 122
!define BAR_W 404
!define BAR_H 8
# rozpakowanie zajmuje pasek do tylu procent, reszta to start programu
!define UNPACK_PCT 92

Var Page_
Var Fill
Var StatusLbl
Var PctLbl
Var FontBig
Var FontSmall
Var T0
Var LastPct
Var LastText
Var TxtUnpack
Var TxtLeft
Var TxtStart
Var TxtFail

Page instfiles "" SplashShow

Function .onInit
  !insertmacro check64BitAndSetRegView
  StrCpy $INSTDIR "$TEMP\${UNPACK_DIR_NAME}"

  # Drugie uruchomienie: nie ruszaj plików działającego programu.
  System::Call 'kernel32::CreateMutex(p 0, i 0, t "VideoCut-${UNPACK_DIR_NAME}") p .r0 ?e'
  Pop $1
  ${If} $1 = 183
    ${If} ${FileExists} "$INSTDIR\.ready"
      ${StdUtils.GetAllParameters} $R0 0
      System::Call 'user32::AllowSetForegroundWindow(i -1)'
      Exec '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" $R0'
    ${EndIf}
    SetErrorLevel 0
    Quit
  ${EndIf}

  # język z ustawień programu, a przy pierwszym uruchomieniu taki jak w Windows (0x15 = polski)
  System::Call 'kernel32::GetUserDefaultUILanguage() i .r3'
  IntOp $3 $3 & 0x3FF
  ${If} $3 = 0x15
    StrCpy $3 "pl"
  ${Else}
    StrCpy $3 "en"
  ${EndIf}
  ClearErrors
  FileOpen $0 "$APPDATA\${APP_FILENAME}\settings.json" r
  ${IfNot} ${Errors}
    ${Do}
      ClearErrors
      FileRead $0 $1
      ${If} ${Errors}
        ${ExitDo}
      ${EndIf}
      StrCpy $2 $1 11
      ${If} $2 == '  "lang": "'
        StrCpy $3 $1 2 11
      ${EndIf}
    ${Loop}
    FileClose $0
  ${EndIf}
  ${If} $3 == "pl"
    StrCpy $TxtUnpack "Przygotowywanie programu…"
    StrCpy $TxtLeft "jeszcze ok."
    StrCpy $TxtStart "Uruchamianie…"
    StrCpy $TxtFail "Nie udało się rozpakować programu. Sprawdź, czy na dysku jest co najmniej 1 GB wolnego miejsca."
  ${Else}
    StrCpy $TxtUnpack "Preparing the app…"
    StrCpy $TxtLeft "about"
    StrCpy $TxtStart "Starting…"
    StrCpy $TxtFail "The app could not be unpacked. Check that the disk has at least 1 GB of free space."
  ${EndIf}
  ClearErrors
FunctionEnd

Function .onGUIInit
  InitPluginsDir
  # okno bez ramki, wyśrodkowane
  System::Call 'user32::SetWindowLong(p $HWNDPARENT, i -16, i 0x82000000)'
  System::Call 'user32::GetSystemMetrics(i 0) i .r0'
  System::Call 'user32::GetSystemMetrics(i 1) i .r1'
  IntOp $0 $0 - ${WIN_W}
  IntOp $0 $0 / 2
  IntOp $1 $1 - ${WIN_H}
  IntOp $1 $1 / 2
  System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i r0, i r1, i ${WIN_W}, i ${WIN_H}, i 0x24)'
  SendMessage $HWNDPARENT ${WM_SETTEXT} 0 "STR:${PRODUCT_NAME}"
  SetCtlColors $HWNDPARENT ${C_FG} ${C_BG}
FunctionEnd

!macro HideChildren PARENT
  System::Call 'user32::GetWindow(p ${PARENT}, i 5) p .r1'
  ${DoWhile} $1 P<> 0
    ShowWindow $1 0
    System::Call 'user32::GetWindow(p r1, i 2) p .r1'
  ${Loop}
!macroend

!macro Label VAR TEXT X Y W H STYLE FONT FG BG
  System::Call 'user32::CreateWindowEx(i 0, t "STATIC", t "${TEXT}", i ${STYLE}, i ${X}, i ${Y}, i ${W}, i ${H}, p $Page_, p 0, p 0, p 0) p .s'
  Pop ${VAR}
  SendMessage ${VAR} ${WM_SETFONT} ${FONT} 1
  SetCtlColors ${VAR} ${FG} ${BG}
!macroend

Function SplashShow
  !insertmacro HideChildren $HWNDPARENT
  FindWindow $Page_ "#32770" "" $HWNDPARENT
  !insertmacro HideChildren $Page_
  SetCtlColors $Page_ ${C_FG} ${C_BG}
  System::Call 'user32::SetWindowPos(p $Page_, p 0, i 0, i 0, i ${WIN_W}, i ${WIN_H}, i 0x14)'
  CreateFont $FontBig "Segoe UI Semibold" 18
  CreateFont $FontSmall "Segoe UI" 9

  # ikona z pliku exe
  System::Call 'kernel32::GetModuleHandle(p 0) p .r2'
  System::Call 'user32::LoadImage(p r2, p 103, i 1, i 64, i 64, i 0) p .r3'
  !insertmacro Label $4 "" 28 26 64 64 0x50000043 $FontSmall ${C_FG} ${C_BG}
  SendMessage $4 0x0170 $3 0

  !insertmacro Label $4 "${PRODUCT_NAME}" 108 28 320 36 0x50000000 $FontBig ${C_FG} ${C_BG}
  !insertmacro Label $4 "${VERSION}" 109 64 320 20 0x50000000 $FontSmall ${C_FG2} ${C_BG}
  !insertmacro Label $Fill "" ${BAR_X} ${BAR_Y} 0 ${BAR_H} 0x50000000 $FontSmall ${C_FG} ${C_ACCENT}
  !insertmacro Label $4 "" ${BAR_X} ${BAR_Y} ${BAR_W} ${BAR_H} 0x54000000 $FontSmall ${C_FG} ${C_TRACK}
  !insertmacro Label $StatusLbl "$TxtUnpack" ${BAR_X} 142 330 22 0x50000000 $FontSmall ${C_FG2} ${C_BG}
  !insertmacro Label $PctLbl "0%" 362 142 70 22 0x50000002 $FontSmall ${C_FG} ${C_BG}
  StrCpy $LastPct 0
FunctionEnd

# $R7 = procent
Function SetPct
  ${If} $R7 > $LastPct
    StrCpy $LastPct $R7
    IntOp $R6 $R7 * ${BAR_W}
    IntOp $R6 $R6 / 100
    System::Call 'user32::SetWindowPos(p $Fill, p 0, i 0, i 0, i $R6, i ${BAR_H}, i 0x16)'
    SendMessage $PctLbl ${WM_SETTEXT} 0 "STR:$R7%"
  ${EndIf}
FunctionEnd

# wywoływane przez nsis7z w trakcie rozpakowywania: rozpakowane i wszystkie bajty
Function OnUnpack
  Pop $R8
  Pop $R9
  IntOp $R8 $R8 / 1024
  IntOp $R9 $R9 / 1024
  ${If} $R9 > 0
    IntOp $R7 $R8 * ${UNPACK_PCT}
    IntOp $R7 $R7 / $R9
    Call SetPct
    # pozostały czas; pierwsze pomiary są zbyt niepewne, żeby je pokazywać
    System::Call 'kernel32::GetTickCount() i .R5'
    IntOp $R5 $R5 - $T0
    ${If} $R5 > 1200
    ${AndIf} $R7 > 5
      IntOp $R4 $R5 / $R7
      IntOp $R3 100 - $R7
      IntOp $R4 $R4 * $R3
      IntOp $R4 $R4 / 1000
      IntOp $R4 $R4 + 1
      StrCpy $R4 "$TxtUnpack $TxtLeft $R4 s"
      ${If} $R4 != $LastText
        StrCpy $LastText $R4
        SendMessage $StatusLbl ${WM_SETTEXT} 0 "STR:$R4"
      ${EndIf}
    ${EndIf}
  ${EndIf}
FunctionEnd

Section
  System::Call 'kernel32::GetTickCount() i .s'
  Pop $T0
  RMDir /r $INSTDIR
  SetOutPath $INSTDIR

  !ifdef COMPRESS
    SetCompress off
  !endif
  File /oname=$PLUGINSDIR\app.7z "${APP_64}"
  !ifdef COMPRESS
    SetCompress "${COMPRESS}"
  !endif

  GetFunctionAddress $R0 OnUnpack
  Nsis7z::ExtractWithCallback "$PLUGINSDIR\app.7z" $R0
  Delete "$PLUGINSDIR\app.7z"

  System::Call 'Kernel32::SetEnvironmentVariable(t, t)i ("PORTABLE_EXECUTABLE_DIR", "$EXEDIR").r0'
  System::Call 'Kernel32::SetEnvironmentVariable(t, t)i ("PORTABLE_EXECUTABLE_FILE", "$EXEPATH").r0'
  System::Call 'Kernel32::SetEnvironmentVariable(t, t)i ("PORTABLE_EXECUTABLE_APP_FILENAME", "${APP_FILENAME}").r0'
  # program tworzy ten plik, gdy pokaże swoje okno
  System::Call 'Kernel32::SetEnvironmentVariable(t, t)i ("VC_READY_FILE", "$INSTDIR\.ready").r0'
  ${StdUtils.GetAllParameters} $R0 0

  SendMessage $StatusLbl ${WM_SETTEXT} 0 "STR:$TxtStart"
  System::Call 'user32::AllowSetForegroundWindow(i -1)'
  System::Call '*(i 68, i 0, i 0, i 0, i 0, i 0, i 0, i 0, i 0, i 0, i 0, i 0, i 0, i 0, i 0, i 0, i 0) p .r1'
  System::Call '*(p 0, p 0, i 0, i 0) p .r2'
  StrCpy $R1 '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" $R0'
  System::Call 'kernel32::CreateProcess(p 0, t R1, p 0, p 0, i 0, i 0, p 0, p 0, p r1, p r2) i .r3'
  ${If} $3 = 0
    HideWindow
    MessageBox MB_OK|MB_ICONEXCLAMATION "$TxtFail"
    SetErrorLevel 1
  ${Else}
    System::Call '*$2(p .r4, p .r5, i, i)'
    System::Call 'kernel32::CloseHandle(p r5)'
    # czekaj na okno programu, najwyżej minutę
    StrCpy $6 0
    ${Do}
      System::Call 'kernel32::WaitForSingleObject(p r4, i 100) i .r7'
      IntOp $6 $6 + 1
      IntOp $R7 $6 / 4
      IntOp $R7 $R7 + ${UNPACK_PCT}
      ${If} $R7 < 100
        Call SetPct
      ${EndIf}
      ${If} $7 = 0
      ${OrIf} ${FileExists} "$INSTDIR\.ready"
      ${OrIf} $6 > 600
        ${ExitDo}
      ${EndIf}
    ${Loop}
    HideWindow
    System::Call 'kernel32::WaitForSingleObject(p r4, i -1)'
    System::Call 'kernel32::GetExitCodeProcess(p r4, *i .r0)'
    System::Call 'kernel32::CloseHandle(p r4)'
    SetErrorLevel $0
  ${EndIf}
  System::Free $1
  System::Free $2

  SetOutPath $EXEDIR
  RMDir /r $INSTDIR
SectionEnd
