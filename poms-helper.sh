#!/usr/bin/env bash

PROJECT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPORT="$PROJECT_DIR/POMS-HELPER-REPORT.txt"

clear
echo "=========================================="
echo "       POMS - LOCAL PROJECT ASSISTANT"
echo "=========================================="
echo
echo "المشروع: $PROJECT_DIR"
echo "هذا الإصدار للفحص وجمع طلبات التعديل فقط."
echo

pause() {
  echo
  read -rp "اضغط Enter للمتابعة..."
}

scan_whatsapp() {
  {
    echo "===== POMS WHATSAPP INSPECTION ====="
    date
    echo
    echo "===== SCHEMA ====="
    grep -n -C 3 "whatsappGroups" src/db/schema.ts
    echo
    echo "===== MIGRATION ====="
    ls -l drizzle/*whatsapp* 2>/dev/null
    echo
    echo "===== SERVER IMPORTS ====="
    sed -n '1,45p' server/app.ts
    echo
    echo "===== AUTH HELPERS ====="
    grep -nE "requireAuth|requirePerm|requireSuperAdmin" server/app.ts
    echo
    echo "===== REQUEST ROUTES ====="
    grep -nE "app\\.(get|post|put|patch|delete)\\(" server/app.ts
    echo
    echo "===== REQUEST MINISTRIES ====="
    grep -n -C 2 "requestMinistries" server/app.ts
    echo
    echo "===== FRONTEND WHATSAPP ====="
    grep -n -C 3 "getWhatsAppLink\\|buildWhatsAppRequestUrl" \
      src/components/requests/RequestsView.tsx
    echo
    echo "===== TYPES ====="
    grep -n -C 2 "requestMinistries\\|interface RequestRecord" \
      src/types/poms.ts
  } > "$REPORT" 2>&1

  echo "تم الفحص وحفظ التقرير:"
  echo "$REPORT"
  echo
  cat "$REPORT"
}

scan_project() {
  {
    echo "===== PROJECT HEALTH ====="
    date
    echo
    echo "===== NODE ====="
    node -v
    npm -v
    echo
    echo "===== PACKAGE SCRIPTS ====="
    node -e "console.log(JSON.stringify(require('./package.json').scripts,null,2))"
    echo
    echo "===== TYPESCRIPT CONFIG ====="
    ls -l tsconfig*.json
    echo
    echo "===== DRIZZLE FILES ====="
    ls -lh drizzle
    echo
    echo "===== GIT STATUS ====="
    git status --short 2>&1
  } > "$REPORT" 2>&1

  echo "تم الفحص وحفظ التقرير:"
  echo "$REPORT"
  cat "$REPORT"
}

while true; do
  clear
  echo "=========================================="
  echo "          POMS PROJECT ASSISTANT"
  echo "=========================================="
  echo
  echo "1) فحص إضافة مجموعات واتساب"
  echo "2) فحص صحة المشروع والإعدادات"
  echo "3) كتابة طلب تعديل جديد"
  echo "4) عرض آخر تقرير"
  echo "0) خروج"
  echo
  read -rp "اختار رقم العملية: " choice

  case "$choice" in
    1)
      scan_whatsapp
      pause
      ;;
    2)
      scan_project
      pause
      ;;
    3)
      echo
      echo "اكتب التعديل أو الإضافة المطلوبة:"
      read -r -p "> " request
      if [ -n "$request" ]; then
        {
          echo "طلب تعديل جديد"
          date
          echo "$request"
        } > "$PROJECT_DIR/POMS-HELPER-REQUEST.txt"
        echo
        echo "تم حفظ طلبك في:"
        echo "$PROJECT_DIR/POMS-HELPER-REQUEST.txt"
        echo "لم يتم تعديل أي ملف من ملفات المشروع."
      fi
      pause
      ;;
    4)
      if [ -f "$REPORT" ]; then
        cat "$REPORT"
      else
        echo "لا يوجد تقرير سابق."
      fi
      pause
      ;;
    0)
      echo "تم إغلاق المساعد."
      exit 0
      ;;
    *)
      echo "اختيار غير صحيح."
      pause
      ;;
  esac
done
