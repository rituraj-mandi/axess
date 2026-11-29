!macro customInstall
  ; Enable Run on Windows Startup on installation
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Run" "Axess" '"$INSTDIR\Axess.exe"'

  ; Allow Axess, axess-core, and adb through Windows Defender Firewall
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Axess"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="Axess" dir=in action=allow program="$INSTDIR\Axess.exe" enable=yes profile=any'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Axess NectarLink Core"'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Axess Core"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="Axess Core" dir=in action=allow program="$INSTDIR\resources\bin\axess-core.exe" enable=yes profile=any'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Axess ADB"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="Axess ADB" dir=in action=allow program="$INSTDIR\resources\bin\adb.exe" enable=yes profile=any'
!macroend

!macro customUnInstall
  DeleteRegValue HKLM "Software\Microsoft\Windows\CurrentVersion\Run" "Axess"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Axess"
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Axess"'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Axess NectarLink Core"'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Axess Core"'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Axess ADB"'
!macroend
