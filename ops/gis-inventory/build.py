import json, math, re, csv, collections, unicodedata
raw=json.load(open('raw-osm-2026-12-14.json'))['elements']; places=json.load(open('raw-places-2026-12-14.json'))['elements']
PL=[(e['tags'].get('name:ar') or e['tags'].get('name'), e['lat'], e['lon']) for e in places if (e['tags'].get('name:ar') or e['tags'].get('name'))]
# نطاق الدائرة: القرى المؤكدة من مصادر منشورة (وحدات أبو النمرس المحلية + مدينة الحوامدية وقراها في ملف الدليل القائم)
IN={'أبو النمرس','منيل شيحا','شبرمنت','المنوات','الحوامدية','طموه'}
UNSURE={'ساقية مكي','معادي الخبيري','الفاروقية','مساكن نيركو'}
def norm(s): s=unicodedata.normalize('NFKC',s or ''); s=re.sub('[ً-ْـ]','',s); s=s.replace('أ','ا').replace('إ','ا').replace('آ','ا').replace('ى','ي').replace('ة','ه'); return re.sub(r'\s+',' ',s).strip().lower()
def dist(a,b,c,d):
    R=6371000; p=math.radians; x=(p(c)-p(a)); y=(p(d)-p(b)); h=math.sin(x/2)**2+math.cos(p(a))*math.cos(p(c))*math.sin(y/2)**2; return 2*R*math.asin(math.sqrt(h))
def nearest(lat,lon):
    best=min(PL,key=lambda p:dist(lat,lon,p[1],p[2])); return best[0], round(dist(lat,lon,best[1],best[2]))
def has(n,*ws): return any(norm(w) in n for w in ws)
def classify(t):
    name=t.get('name:ar') or t.get('name') or ''; n=norm(name); am=t.get('amenity'); hc=t.get('healthcare'); of=t.get('office'); op=(t.get('operator:type') or '')
    gov_op = op in ('public','government')
    # --- حكومي/خدمي بالاسم أولًا
    if has(n,'الشهر العقاري','توثيق','regitration office','registration office'): return 'government','شهر عقاري وتوثيق'
    if has(n,'السجل المدني','الاحوال المدنيه'): return 'government','سجل مدني'
    if has(n,'التامين الصحي','التأمين الصحي'):
        return ('health','مستشفى تأمين صحي') if am=='hospital' or has(n,'مستشفي') else ('health','مركز طبي / عيادة')
    if has(n,'التامينات'): return 'government','تأمينات اجتماعية'
    if has(n,'التموين'): return 'government','مكتب تموين'
    if has(n,'الضرائب'): return 'government','مصلحة الضرائب'
    if has(n,'مركز تكنولوجي'): return 'government','مركز تكنولوجي'
    if has(n,'مجلس مدينه','مجلس مدينة'): return 'government','مجلس مدينة'
    if has(n,'الوحده المحليه','الوحدة المحلية','مجلس قروي'): return 'government','وحدة محلية'
    if has(n,'محطه مياه','مياه الشرب','شركه المياه'): return 'utilities','مياه الشرب'
    if has(n,'كهرباء'): return 'utilities','كهرباء'
    if has(n,'صرف صحي'): return 'utilities','صرف صحي'
    if has(n,'الجمعيه الزراعيه','مديريه الزراعه','ادارة الزراعه','مصلحه الري','هيئه الري','ادارة الري'): return 'other','إدارة / جمعية زراعية'
    if has(n,'مركز شباب'): return 'other','مركز شباب / نادٍ'
    if has(n,'دار ايتام','ايتام'): return 'social','دار أيتام'
    if has(n,'دار مسنين','مسنين'): return 'social','دار مسنين'
    if has(n,'وحده صحيه','مركز صحي','وحدة صحية'): return 'health','وحدة صحية'
    if has(n,'غسيل كلوي'): return 'health','مركز غسيل كلوي'
    if has(n,'اسعاف','إسعاف') or am=='ambulance_station': return 'health','إسعاف'
    # --- حسب الوسوم
    if am=='hospital':
        if has(n,'جامعي'): return 'health','مستشفى جامعي'
        if gov_op or has(n,'الحوامديه العام','المركزي','العام'): return 'health','مستشفى حكومي'
        if op in ('private',) or has(n,'خاص'): return 'health','مستشفى خاص'
        return 'health',''
    if am in ('clinic','doctors','dentist') or hc in ('clinic','doctor','dentist','centre'): return 'health','مركز طبي / عيادة'
    if hc in ('laboratory','radiology') or has(n,'معمل','تحاليل','اشعه'): return 'health','مركز أشعة وتحاليل'
    if hc in ('physiotherapist','rehabilitation'): return 'health','مركز علاج طبيعي وتأهيل'
    if am=='pharmacy' or hc=='pharmacy': return 'health','صيدلية'
    if hc: return 'health',''
    if am=='police': return 'government','قسم / مركز شرطة'
    if am=='fire_station': return 'government','حماية مدنية'
    if am=='courthouse': return 'government','محكمة / جهة قضائية'
    if am=='townhall': return 'government','مجلس مدينة'
    if am=='post_office': return 'utilities','بريد'
    if am=='kindergarten': return 'education','حضانة تعليمية'
    if am in ('college','university'): return 'education','جامعة / معهد'
    if am=='school':
        if has(n,'ازهر'): return 'education','معهد أزهري'
        if has(n,'ابتدائ'): return 'education','مدرسة ابتدائية'
        if has(n,'اعدادي'): return 'education','مدرسة إعدادية'
        if has(n,'ثانوي'): return 'education','مدرسة ثانوية'
        if has(n,'فني','صناعي','زراعي','تجاري'): return 'education','مدرسة تعليم فني'
        if has(n,'خاص','لغات','دولي','انترناشيونال','international','school') and not gov_op: return 'education','مدرسة خاصة'
        return 'education',''
    if am=='community_centre': return 'other','مركز شباب / نادٍ'
    if am=='library': return 'other','مؤسسة ثقافية / مكتبة'
    if am=='social_facility': return 'social','مؤسسة رعاية اجتماعية'
    if of in ('ngo','association'): return 'social','جمعية / مؤسسة خيرية'
    if am=='bank': return 'industry_trade','بنك / جهة تمويل رسمية'
    if am=='marketplace': return 'other','جهة خدمية عامة أخرى'
    if of in ('government','administrative') or t.get('government'): return 'government',''
    if t.get('emergency'): return 'government',''
    return None,None
SEC_AR={'health':'صحي','education':'تعليمي','government':'حكومي وإداري','social':'تضامن ورعاية اجتماعية','utilities':'مرافق','industry_trade':'صناعة وتجارة','other':'أخرى'}
rows=[]; skipped=collections.Counter()
for e in raw:
    t=e.get('tags',{}); name=(t.get('name:ar') or t.get('name') or '').strip()
    lat=e.get('lat') or e.get('center',{}).get('lat'); lon=e.get('lon') or e.get('center',{}).get('lon')
    if lat is None: continue
    if t.get('highway') or re.match(r'^(شارع|حاره|حارة|امتداد|طريق|ميدان|نزله|ش )',norm(name)): skipped['أسماء شوارع']+=1; continue
    if t.get('office')=='diplomatic' or t.get('amenity')=='fire_hydrant': skipped['سفارات/محابس']+=1; continue
    sec,typ=classify(t)
    if sec is None: skipped['غير مصنّف']+=1; continue
    if not name: skipped['بلا اسم']+=1; continue
    loc,d=nearest(lat,lon); scope='داخل' if loc in IN else ('يحتاج تأكيد' if loc in UNSURE else 'خارج')
    rows.append(dict(name=name,name_en=t.get('name:en',''),sector=sec,type=typ,locality=loc,dist_m=d,scope=scope,lat=round(lat,6),lng=round(lon,6),phone=t.get('phone') or t.get('contact:phone') or '',website=t.get('website') or t.get('contact:website') or '',hours=t.get('opening_hours',''),operator=t.get('operator',''),ownership={'public':'حكومي','government':'حكومي','private':'خاص'}.get(t.get('operator:type',''),'غير محدد'),osm=f"{e['type']}/{e['id']}"))
# إزالة التكرار: نفس الاسم المطبّع والقطاع خلال 150 متر
out=[]
for r in rows:
    k=norm(r['name'])
    dup=[o for o in out if norm(o['name'])==k and o['sector']==r['sector'] and dist(o['lat'],o['lng'],r['lat'],r['lng'])<150]
    if dup:
        for f in ('type','phone','website','hours','operator'):
            if not dup[0][f] and r[f]: dup[0][f]=r[f]
        dup[0]['osm']+=' ; '+r['osm']; continue
    out.append(r)
json.dump(out,open('facilities-all.json','w'),ensure_ascii=False,indent=1)
print('raw',len(raw),'classified',len(rows),'after-dedupe',len(out),dict(skipped))
c=collections.Counter((r['scope']) for r in out); print(c)
for sc in ('داخل','يحتاج تأكيد'):
    print('==',sc, collections.Counter(r['sector'] for r in out if r['scope']==sc))
    print(collections.Counter(r['locality'] for r in out if r['scope']==sc))
# الفئات التي طلبها المالك
want={'الشهر العقاري':'شهر عقاري وتوثيق','السجل المدني':'سجل مدني','التأمين الصحي':'مستشفى تأمين صحي','مجلس مدينة':'مجلس مدينة','وحدة محلية':'وحدة محلية','شرطة':'قسم / مركز شرطة','وحدة صحية':'وحدة صحية','مستشفى':None}
for k,v in want.items():
    n=len([r for r in out if r['scope']!='خارج' and (r['type']==v if v else 'مستشفى' in r['name'])]); print(k,n)
E=None
