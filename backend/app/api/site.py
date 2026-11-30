"""全站可运营内容配置接口。

公开：GET /api/site-config —— 返回品牌、页脚、联系方式、关于页配置。
管理：GET/PUT /api/admin/site-config —— 后台「站点内容」编辑，content 权限。
数据落在 site_config 单例表（JSON），随同一个数据库备份 / 迁移。
"""
import logging
from copy import deepcopy
from typing import Any

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import ctx_uid, log_action
from app.core.middleware import get_client_ip
from app.core.permissions import require_permission
from app.db.models import SiteConfig
from app.db.session import get_db
from app.schemas.site import SiteConfigOut, SiteConfigUpdate

logger = logging.getLogger("gdueca.site")

public_router = APIRouter(prefix="/api/site-config", tags=["site-config-public"])
admin_router = APIRouter(prefix="/api/admin/site-config", tags=["site-config-admin"])


def _ml(zh: str, en: str) -> dict[str, str]:
    return {"zh-cn": zh, "zh-hk": zh, "zh-mo": zh, "zh-tw": zh, "en-gb": en}


def _l13(
    zh_cn: str, zh_hk: str, ja_jp: str, ko_kr: str, en_gb: str,
    es_es: str, fr_fr: str, de_de: str, pt_pt: str, it_it: str,
    zh_tw: str | None = None,
) -> dict[str, str]:
    """13 语种文案（港/澳共用繁体港式用词，en-us 与 en-gb 同文）。"""
    return {
        "zh-cn": zh_cn, "zh-hk": zh_hk, "zh-mo": zh_hk, "zh-tw": zh_tw or zh_hk,
        "ja-jp": ja_jp, "ko-kr": ko_kr, "en-gb": en_gb, "en-us": en_gb,
        "es-es": es_es, "fr-fr": fr_fr, "de-de": de_de, "pt-pt": pt_pt, "it-it": it_it,
    }


# 首页/页脚可见文案的 13 语种补丁。
# 历史 _ml() 只填中文四地与 en-gb，日/韩/西/法/德/葡/意为空 → pickI18n 回退 zh-cn，
# 于是英/日/韩/欧语首页的品牌名、版权与页脚说明整块显示简体中文。
SITE_TEXT_ENRICH: dict[str, dict[str, str]] = {
    "brand.name": _l13(
        "广东第二师范学院计算机协会", "廣東第二師範學院計算機協會",
        "広東第二師範学院コンピュータ協会", "광둥제2사범학원 컴퓨터학회",
        "GDUE Computer Association",
        "Asociación de Computación de la Universidad de Educación de Guangdong",
        "Association informatique de l'Université d'éducation du Guangdong",
        "Computerverein der Pädagogischen Universität Guangdong",
        "Associação de Computação da Universidade de Educação de Guangdong",
        "Associazione informatica dell'Università di educazione del Guangdong",
    ),
    "brand.tagline": _l13(
        "技术、创意与同伴", "技術、創意與同伴",
        "技術・アイデア・仲間", "기술, 창의력, 그리고 동료",
        "Technology, creativity, and company",
        "Tecnología, creatividad y compañía",
        "Technologie, créativité et convivialité",
        "Technik, Kreativität und Gemeinschaft",
        "Tecnologia, criatividade e companhia",
        "Tecnologia, creatività e compagnia",
    ),
    "brand.description": _l13(
        "广东二师计协成立于 2008 年，是花都校区学术科技类社团。",
        "廣東二師計協成立於 2008 年，是花都校區學術科技類社團。",
        "広東二師計協は2008年に創立された花都キャンパスの学術・技術系サークルです。",
        "광둥2사 컴퓨터학회는 2008년에 설립된 화두 캠퍼스의 학술·기술 동아리입니다.",
        "Founded in 2008, GDUECA is an academic technology club on the Huadu Campus.",
        "Fundada en 2008, la Asociación de Computación GDUECA es un club académico y tecnológico del campus de Huadu.",
        "Fondée en 2008, l'Association informatique GDUECA est un club académique et technique du campus de Huadu.",
        "Der GDUECA Computerverein wurde 2008 gegründet und ist ein akademischer Technikverein am Campus Huadu.",
        "Fundada em 2008, a Associação de Computação GDUECA é uma associação académica e tecnológica do campus de Huadu.",
        "L'Associazione informatica GDUECA, fondata nel 2008, è un club accademico e tecnologico del campus di Huadu.",
    ),
    "brand.parent_organization": _l13(
        "广东第二师范学院", "廣東第二師範學院",
        "広東第二師範学院", "광둥제2사범학원",
        "Guangdong University of Education",
        "Universidad de Educación de Guangdong",
        "Université d'éducation du Guangdong",
        "Pädagogische Universität Guangdong",
        "Universidade de Educação de Guangdong",
        "Università di educazione del Guangdong",
    ),
    "footer.description": _l13(
        "服务广大同学，推广校园计算机文化。", "服務廣大同學，推廣校園計算機文化。",
        "学生に奉仕し、キャンパスのコンピュータ文化を広めます。",
        "학우들을 위해 봉사하고 캠퍼스 컴퓨터 문화를 확산합니다.",
        "Serving students and promoting campus computer culture.",
        "Al servicio del alumnado, promoviendo la cultura informática en el campus.",
        "Au service des étudiants, pour la culture informatique sur le campus.",
        "Für Studierende da, Campus-Computerkultur fördern.",
        "Ao serviço dos estudantes, divulgando a cultura informática no campus.",
        "Al servizio degli studenti, per diffondere la cultura informatica nel campus.",
    ),
    "footer.copyright": _l13(
        "© 2008–2026 广东第二师范学院计算机协会", "© 2008–2026 廣東第二師範學院計算機協會",
        "© 2008–2026 広東第二師範学院コンピュータ協会",
        "© 2008–2026 광둥제2사범학원 컴퓨터학회",
        "© 2008–2026 GDUE Computer Association",
        "© 2008–2026 Asociación de Computación de la Universidad de Educación de Guangdong",
        "© 2008–2026 Association informatique de l'Université d'éducation du Guangdong",
        "© 2008–2026 Computerverein der Pädagogischen Universität Guangdong",
        "© 2008–2026 Associação de Computação da Universidade de Educação de Guangdong",
        "© 2008–2026 Associazione informatica dell'Università di educazione del Guangdong",
    ),
    "footer.note": _l13(
        "由计协技术组维护", "由計協技術組維護",
        "計協技術チームが運営", "컴퓨터학회 기술팀이 운영",
        "Maintained by the GDUECA tech team",
        "Mantenido por el equipo técnico de GDUECA",
        "Entretenu par l'équipe technique de GDUECA",
        "Betreut vom GDUECA-Technikteam",
        "Mantido pela equipa técnica da GDUECA",
        "Gestito dal team tecnico di GDUECA",
    ),
    # ——— 关于页（社团历史 / 部门 / 指导老师 / 荣誉） ———
    "about.timeline.0.text": _l13(
        "计算机协会成立（2008 年 5 月 31 日，花都校区）", "計算機協會成立（2008 年 5 月 31 日，花都校區）",
        "コンピュータ協会が設立（2008年5月31日、花都キャンパス）",
        "컴퓨터학회 설립 (2008년 5월 31일, 화두 캠퍼스)",
        "Computer Association founded on May 31, 2008 (Huadu Campus)",
        "Fundación de la Asociación de Computación (31 de mayo de 2008, campus de Huadu)",
        "Création de l'Association informatique (31 mai 2008, campus de Huadu)",
        "Gründung des Computervereins (31. Mai 2008, Campus Huadu)",
        "Fundação da Associação de Computação (31 de maio de 2008, campus de Huadu)",
        "Fondazione dell'Associazione informatica (31 maggio 2008, campus di Huadu)",
    ),
    "about.timeline.1.text": _l13(
        "微软“创新之旅”校园巡讲，203 人到场", "微軟「創新之旅」校園巡講，203 人到場",
        "マイクロソフト「イノベーション・ジャーニー」キャンパス講演、203 人が参加",
        "마이크로소프트 「이노베이션 저니」 캠퍼스 강연, 203명 참석",
        "Microsoft “Innovation Journey” campus tour with 203 attendees",
        "Gira campus de Microsoft «Innovation Journey», 203 asistentes",
        "Tournée campus Microsoft « Innovation Journey », 203 participants",
        "Microsoft-Campus-Tour „Innovation Journey“ mit 203 Teilnehmenden",
        "Digressão campus da Microsoft «Innovation Journey», 203 participantes",
        "Tour nel campus Microsoft «Innovation Journey», 203 partecipanti",
    ),
    "about.timeline.2.text": _l13(
        "第四届 LOL 电竞比赛，冠军晋级花都区高校友谊赛", "第四屆 LOL 電競比賽，冠軍晉級花都區高校友誼賽",
        "第4回LOLeスポーツ大会、優勝チームが花都区大学親善試合へ進出",
        "제4회 LOL e스포츠 대회, 우승 팀이 화두구 대학 친선 대회 진출",
        "4th LOL esports tournament; champions advanced to the Huadu inter-university friendly",
        "4.º torneo de esports de LOL; el campeón pasó al amistoso universitario de Huadu",
        "4e tournoi d'esport LOL ; le champion s'est qualifié pour l'amical interuniversitaire de Huadu",
        "4. LOL-E-Sport-Turnier; der Sieger zog ins Freundschaftsspiel der Hochschulen Huadu ein",
        "4.º torneio de esports de LOL; o campeão passou ao amigável universitário de Huadu",
        "4º torneo di esport di LOL; il campione è passato all'amichevole universitario di Huadu",
    ),
    "about.timeline.3.text": _l13(
        "首届“西普杯”网络安全技术挑战赛（实验楼 702）", "首屆「西普盃」網絡安全技術挑戰賽（實驗樓 702）",
        "第1回「西普杯」サイバーセキュリティ技術チャレンジ（実験棟702）",
        "제1회 「시푸배」 사이버 보안 기술 챌린지 (실험동 702)",
        "1st “Xipu Cup” cybersecurity challenge (Lab Building 702)",
        "1.er Desafío «Xipu Cup» de ciberseguridad (Edificio de Laboratorios 702)",
        "1er défi « Xipu Cup » de cybersécurité (bâtiment des laboratoires 702)",
        "1. „Xipu Cup“-Cybersecurity-Challenge (Laborgebäude 702)",
        "1.º Desafio «Xipu Cup» de cibersegurança (Edifício de Laboratórios 702)",
        "1º Challenge «Xipu Cup» di cybersicurezza (Edificio laboratori 702)",
    ),
    "about.timeline.4.text": _l13(
        "网络安全知识竞赛“慧眼识骗 安全同行”", "網絡安全知識競賽「慧眼識騙 安全同行」",
        "サイバーセキュリティ知識コンテスト「詐欺を見破り、安全に歩む」",
        "사이버 보안 지식 경진대회 「날카로운 눈으로 사기를 알아채고 안전하게」",
        "“Sharp Eyes Against Fraud” cybersecurity quiz",
        "Concurso de conocimientos de ciberseguridad «Ojo avizor contra la estafa, seguridad para todos»",
        "Concours de connaissances en cybersécurité « Œil affûté contre l'arnaque, sécurité pour tous »",
        "Cybersicherheits-Quiz „Betrug erkennen, sicher unterwegs“",
        "Concurso de conhecimentos de cibersegurança «Olho atento contra a fraude, segurança para todos»",
        "Concorso di conoscenze sulla cybersicurezza «Occhio smaliziato contro le truffe, sicurezza per tutti»",
    ),
    "about.timeline.5.text": _l13(
        "举办首个周年庆", "舉辦首個周年慶",
        "初のアニバーサリーイベントを開催", "첫 주년 기념 행사 개최",
        "First anniversary held",
        "Celebración del primer aniversario",
        "Organisation du premier anniversaire",
        "Erste Jubiläumsfeier ausgerichtet",
        "Realização do primeiro aniversário",
        "Organizzazione del primo anniversario",
    ),
    "about.departments.0.name": _l13(
        "活动部", "活動部", "活動部", "활동부",
        "Activities",
        "Actividades", "Activités", "Aktivitäten", "Atividades", "Attività",
    ),
    "about.departments.0.description": _l13(
        "策划与执行社团活动", "策劃與執行社團活動",
        "サークルイベントの企画・実施", "동아리 행사 기획 및 운영",
        "Plan and run club events",
        "Planificación y ejecución de actividades del club",
        "Concevoir et organiser les activités du club",
        "Vereinsveranstaltungen planen und durchführen",
        "Planear e executar as atividades da associação",
        "Pianificare e realizzare le attività del club",
    ),
    "about.departments.1.name": _l13(
        "办公室", "辦公室", "事務局", "사무국",
        "Office",
        "Oficina", "Bureau", "Geschäftsstelle", "Secretaria", "Segreteria",
    ),
    "about.departments.1.description": _l13(
        "文件、物资与日常事务", "文件、物資與日常事務",
        "書類・物資・日常業務", "문서, 물자 및 일상 업무",
        "Documents, supplies, and daily operations",
        "Documentos, materiales y gestión diaria",
        "Documents, matériel et gestion quotidienne",
        "Dokumente, Material und laufende Verwaltung",
        "Documentos, materiais e gestão diária",
        "Documenti, materiali e gestione quotidiana",
    ),
    "about.departments.2.name": _l13(
        "外联部", "外聯部", "渉外部", "대외협력부",
        "Liaison",
        "Relaciones externas", "Relations externes", "Externe Beziehungen", "Relações externas", "Relazioni esterne",
    ),
    "about.departments.2.description": _l13(
        "校内外合作与资源对接", "校內外合作與資源對接",
        "学内外の連携とリソースの橋渡し", "교내외 협력 및 자원 연계",
        "Partnerships and external resources",
        "Colaboración y recursos dentro y fuera del campus",
        "Partenariats et ressources internes et externes",
        "Kooperationen und Ressourcen inner- und außerhalb des Campus",
        "Parcerias e recursos dentro e fora do campus",
        "Collaborazioni e risorse dentro e fuori dal campus",
    ),
    "about.departments.3.name": _l13(
        "宣传部", "宣傳部", "広報部", "홍보부",
        "Publicity",
        "Publicidad", "Communication", "Öffentlichkeitsarbeit", "Comunicação", "Comunicazione",
    ),
    "about.departments.3.description": _l13(
        "视觉、内容与社群运营", "視覺、內容與社群運營",
        "ビジュアル・コンテンツ・コミュニティ運営", "비주얼, 콘텐츠 및 커뮤니티 운영",
        "Visuals, content, and community",
        "Diseño visual, contenidos y comunidad",
        "Visuels, contenus et animation de communauté",
        "Visuals, Inhalte und Community",
        "Visuais, conteúdos e comunidade",
        "Visual, contenuti e community",
    ),
    "about.departments.4.name": _l13(
        "财务部", "財務部", "会計部", "재무부",
        "Finance",
        "Finanzas", "Finances", "Finanzen", "Finanças", "Finanze",
    ),
    "about.departments.4.description": _l13(
        "预算、报销与账目公开", "預算、報銷與帳目公開",
        "予算・経費精算・収支の公開", "예산, 비용 정산 및 회계 공개",
        "Budgeting, reimbursement, and transparency",
        "Presupuesto, reembolsos y transparencia contable",
        "Budget, remboursements et transparence des comptes",
        "Budget, Erstattungen und transparente Buchführung",
        "Orçamento, reembolsos e contas transparentes",
        "Budget, rimborsi e contabilità trasparente",
    ),
    "about.departments.5.name": _l13(
        "义务维修队", "義務維修隊", "無料修理班", "무료 수리팀",
        "Repair Team",
        "Equipo de reparación", "Équipe de réparation", "Reparaturteam", "Equipa de reparação", "Squadra riparazioni",
    ),
    "about.departments.5.description": _l13(
        "为全校同学提供电脑维修", "為全校同學提供電腦維修",
        "全学の学生にパソコン修理を提供", "전교 학생에게 컴퓨터 수리 제공",
        "Free computer repair for the campus",
        "Reparación gratuita de ordenadores para todo el campus",
        "Réparation informatique gratuite pour tout le campus",
        "Kostenlose Computerreparatur für den ganzen Campus",
        "Reparação gratuita de computadores para todo o campus",
        "Riparazione gratuita di computer per tutto il campus",
    ),
    "about.teachers.0.name": _l13(
        "张谦", "張謙", "張謙", "장첸",
        "Qian Zhang", "Qian Zhang", "Qian Zhang", "Qian Zhang", "Qian Zhang", "Qian Zhang",
    ),
    "about.teachers.0.title": _l13(
        "指导老师 · 网络工程教研室主任（2019 年起）", "指導老師 · 網絡工程教研室主任（2019 年起）",
        "指導教員・ネットワーク工学科教研室主任（2019年より）",
        "지도교사 · 네트워크공학 교수실 주임 (2019년부터)",
        "Advisor · Head of Network Engineering Teaching Office (since 2019)",
        "Profesor asesor · Jefe del Departamento de Ingeniería de Redes (desde 2019)",
        "Enseignant référent · Responsable du département d'ingénierie réseau (depuis 2019)",
        "Betreuungslehrer · Leiter der Fachgruppe Netzwerktechnik (seit 2019)",
        "Professor orientador · Chefe do Departamento de Engenharia de Redes (desde 2019)",
        "Docente tutor · Responsabile del dipartimento di ingegneria di rete (dal 2019)",
    ),
    "about.teachers.1.name": _l13(
        "张渝荣", "張渝榮", "張渝栄", "장위룽",
        "Yurong Zhang", "Yurong Zhang", "Yurong Zhang", "Yurong Zhang", "Yurong Zhang", "Yurong Zhang",
    ),
    "about.teachers.1.title": _l13(
        "指导老师 · 计算机科学系（2013—2018 年）", "指導老師 · 計算機科學系（2013—2018 年）",
        "指導教員・コンピュータ科学学科（2013—2018年）",
        "지도교사 · 컴퓨터과학과 (2013—2018)",
        "Advisor · Computer Science Department (2013–2018)",
        "Profesor asesor · Departamento de Ciencias de la Computación (2013-2018)",
        "Enseignant référent · Département d'informatique (2013-2018)",
        "Betreuungslehrer · Fachbereich Informatik (2013–2018)",
        "Professor orientador · Departamento de Ciências da Computação (2013–2018)",
        "Docente tutor · Dipartimento di informatica (2013-2018)",
    ),
    "about.honors.0.text": _l13(
        "网络安全知识竞赛获属地街道、派出所好评，申报校“十佳品牌活动”",
        "網絡安全知識競賽獲屬地街道、派出所好評，申報校「十佳品牌活動」",
        "サイバーセキュリティ知識コンテストが地元の街道事務所・派出所から好評を得、大学「トップ10ブランドイベント」に推薦",
        "사이버 보안 지식 경진대회가 관할 가도사무소와 파출소의 호평을 받았고, 대학 「우수 브랜드 활동 톱10」에 신청",
        "Anti-fraud contest praised by local authorities; nominated for Top-10 campus brand events",
        "El concurso de ciberseguridad recibió elogios del subdistrito y la comisaría locales; nominado a las «10 mejores actividades de marca» de la universidad",
        "Le concours de cybersécurité salué par le sous-district et le commissariat locaux ; candidat aux « 10 meilleures activités de marque » de l'université",
        "Das Cybersicherheits-Quiz wurde von Stadtteilbüro und Polizeiwache gelobt; Nominierung für die „Top-10-Markenveranstaltungen“ der Hochschule",
        "O concurso de cibersegurança recebeu elogios da subfreguesia e do posto policial locais; nomeado para as «10 melhores atividades de marca» da universidade",
        "Il concorso di cybersicurezza ha ricevuto elogi dal distretto e dal commissariato locali; candidato alle «10 migliori attività di marca» dell'università",
    ),
    "about.honors.1.text": _l13(
        "单场知识竞赛报名破千，覆盖两校区 14 个院系",
        "單場知識競賽報名破千，覆蓋兩校區 14 個院系",
        "1回の知識コンテストで申込者1,000人超、2キャンパス14学部をカバー",
        "단일 지식 경진대회 신청 1,000명 돌파, 두 캠퍼스 14개 학부 대상",
        "A single knowledge contest drew 1,000+ registrations across 14 schools on two campuses",
        "Un solo concurso superó los 1.000 inscritos y abarcó 14 facultades de dos campus",
        "Un seul concours a dépassé 1 000 inscriptions et couvert 14 facultés sur deux campus",
        "Ein einzelnes Quiz erreichte über 1.000 Anmeldungen aus 14 Fachbereichen auf zwei Campus",
        "Um único concurso ultrapassou 1.000 inscrições e abrangeu 14 faculdades em dois campus",
        "Un solo concorso ha superato le 1.000 iscrizioni e coperto 14 facoltà in due campus",
    ),
    "about.honors.2.text": _l13(
        "LOL 电竞校队晋级花都区高校友谊赛与技嘉 GTL 联赛",
        "LOL 電競校隊晉級花都區高校友誼賽與技嘉 GTL 聯賽",
        "LOLeスポーツ校代表チームが花都区大学親善試合とGIGABYTE GTLリーグへ進出",
        "LOL e스포츠 교대표팀이 화두구 대학 친선 대회와 기가바이트 GTL 리그 진출",
        "LOL esports team advanced to the Huadu inter-university friendly and the Gigabyte GTL league",
        "El equipo de esports de LOL avanzó al amistoso universitario de Huadu y a la liga GTL de Gigabyte",
        "L'équipe d'esport LOL s'est qualifiée pour l'amical interuniversitaire de Huadu et la ligue GTL de Gigabyte",
        "Das LOL-E-Sport-Team zog ins Freundschaftsspiel der Hochschulen Huadu und in die Gigabyte-GTL-Liga ein",
        "A equipa de esports de LOL passou ao amigável universitário de Huadu e à liga GTL da Gigabyte",
        "La squadra di esport LOL è passata all'amichevole universitario di Huadu e alla lega GTL di Gigabyte",
    ),
    "about.honors.3.text": _l13(
        "义务维修与二级备考课常年服务全校多院系同学",
        "義務維修與二級備考課常年服務全校多院系同學",
        "無料修理と国家計算機等級試験（2級）対策講座が年間を通じて全学の多学部の学生に奉仕",
        "무료 수리와 2급 대비 강좌가 연중 전교 여러 학부 학생에게 서비스 제공",
        "Free repair clinics and NCRE prep courses serve students across many schools year-round",
        "La reparación gratuita y los cursos de preparación del examen de nivel 2 atienden todo el año a estudiantes de varias facultades",
        "La réparation gratuite et les cours de préparation au niveau 2 servent toute l'année des étudiants de plusieurs facultés",
        "Kostenlose Reparatur und Vorbereitungskurse für die Stufe 2 betreuen ganzjährig Studierende vieler Fachbereiche",
        "A reparação gratuita e os cursos de preparação para o nível 2 servem durante todo o ano estudantes de várias faculdades",
        "La riparazione gratuita e i corsi di preparazione al livello 2 servono tutto l'anno studenti di più facoltà",
    ),
    "about.honors_title": _l13(
        "社团荣誉", "社團榮譽", "サークルの栄誉", "학회의 영예",
        "Honors",
        "Distinciones del club", "Distinctions du club", "Auszeichnungen des Vereins", "Distinções da associação", "Riconoscimenti del club",
    ),
    "about.honors_subtitle": _l13(
        "一路走来的公开记录", "一路走來的公開記錄",
        "これまでの公開記録", "지금까지의 공개 기록",
        "Public milestones along the way",
        "Registro público de nuestro recorrido",
        "Le registre public de notre parcours",
        "Öffentliche Chronik unseres Weges",
        "Registo público do nosso percurso",
        "Il registro pubblico del nostro percorso",
    ),
}


def _container(root: Any, segs: list[str]) -> Any:
    """按点号路径逐级取容器；数字段表示数组下标，缺失时自动补建。"""
    cur: Any = root
    for seg in segs:
        if isinstance(cur, list):
            idx = int(seg)
            while len(cur) <= idx:
                cur.append({})
            if not isinstance(cur[idx], (dict, list)):
                cur[idx] = {}
            cur = cur[idx]
        elif isinstance(cur, dict):
            nxt = cur.get(seg)
            if not isinstance(nxt, (dict, list)):
                nxt = {}
                cur[seg] = nxt
            cur = nxt
        else:
            return None
    return cur


def apply_locale_enrich(data: dict[str, Any]) -> dict[str, Any]:
    """把 SITE_TEXT_ENRICH 注入配置：只补空位，绝不覆盖已有非空译文（幂等）。

    支持 `about.timeline.0.text` 这类数组下标路径。
    """
    out = deepcopy(data)
    for dotted, texts in SITE_TEXT_ENRICH.items():
        segs = dotted.split(".")
        parent = _container(out, segs[:-1])
        if parent is None:
            continue
        slot = segs[-1]
        is_list = isinstance(parent, list)
        if is_list:
            idx = int(slot)
            while len(parent) <= idx:
                parent.append({})
            cur = parent[idx] if isinstance(parent[idx], dict) else {}
        else:
            cur = parent.get(slot)
            if not isinstance(cur, dict):
                cur = {}
        for loc, value in texts.items():
            existing = cur.get(loc)
            # 繁体三地若只是 _ml() 复制过来的简体原文，替换为真正的繁体译文；
            # 管理员手改过的繁体不在此列，保持原样。
            tainted = (
                loc in ("zh-hk", "zh-mo", "zh-tw")
                and isinstance(existing, str)
                and existing.strip() == texts.get("zh-cn", "").strip()
            )
            if tainted or not isinstance(existing, str) or not existing.strip():
                cur[loc] = value
        if is_list:
            parent[int(slot)] = cur
        else:
            parent[slot] = cur
    return out


DEFAULT_SITE_CONFIG: dict[str, Any] = apply_locale_enrich({
    "brand": {
        "name": _ml("广东第二师范学院计算机协会", "GDUE Computer Association"),
        "short_name": "GDUECA",
        "tagline": _ml("技术、创意与同伴", "Technology, creativity, and company"),
        "description": _ml(
            "广东二师计协成立于 2008 年，是花都校区学术科技类社团。",
            "Founded in 2008, GDUECA is an academic technology club on the Huadu Campus.",
        ),
        "parent_organization": _ml("广东第二师范学院", "Guangdong University of Education"),
        "logo_text": ">_",
        "logo_url": None,
        "repo_url": "",
    },
    "footer": {
        "description": _ml(
            "服务广大同学，推广校园计算机文化。",
            "Serving students and promoting campus computer culture.",
        ),
        "email": "",
        "address": {},
        "github": {"label": "", "url": ""},
        "qq": {"label": "", "url": ""},
        "wechat": {"label": "", "url": ""},
        "copyright": _ml(
            "© 2008–2026 广东第二师范学院计算机协会",
            "© 2008–2026 GDUE Computer Association",
        ),
        "note": _ml("由计协技术组维护", "Maintained by the GDUECA tech team"),
        "icp": "",
    },
    "about": {
        "timeline": [
            {"year": "2008", "text": _ml("计算机协会成立（2008 年 5 月 31 日，花都校区）", "Computer Association founded on May 31, 2008 (Huadu Campus)")},
            {"year": "2013", "text": _ml("微软“创新之旅”校园巡讲，203 人到场", "Microsoft “Innovation Journey” campus tour with 203 attendees")},
            {"year": "2017", "text": _ml("第四届 LOL 电竞比赛，冠军晋级花都区高校友谊赛", "4th LOL esports tournament; champions advanced to the Huadu inter-university friendly")},
            {"year": "2018", "text": _ml("首届“西普杯”网络安全技术挑战赛（实验楼 702）", "1st “Xipu Cup” cybersecurity challenge (Lab Building 702)")},
            {"year": "2022", "text": _ml("网络安全知识竞赛“慧眼识骗 安全同行”", "“Sharp Eyes Against Fraud” cybersecurity quiz")},
            {"year": "2024", "text": _ml("举办首个周年庆", "First anniversary held")},
        ],
        "departments": [
            {"icon": "calendar-check", "name": _ml("活动部", "Activities"), "description": _ml("策划与执行社团活动", "Plan and run club events")},
            {"icon": "briefcase", "name": _ml("办公室", "Office"), "description": _ml("文件、物资与日常事务", "Documents, supplies, and daily operations")},
            {"icon": "handshake", "name": _ml("外联部", "Liaison"), "description": _ml("校内外合作与资源对接", "Partnerships and external resources")},
            {"icon": "megaphone", "name": _ml("宣传部", "Publicity"), "description": _ml("视觉、内容与社群运营", "Visuals, content, and community")},
            {"icon": "wallet", "name": _ml("财务部", "Finance"), "description": _ml("预算、报销与账目公开", "Budgeting, reimbursement, and transparency")},
            {"icon": "wrench", "name": _ml("义务维修队", "Repair Team"), "description": _ml("为全校同学提供电脑维修", "Free computer repair for the campus")},
        ],
        "teachers": [
            {
                "name": _ml("张谦", "Qian Zhang"),
                "title": _ml("指导老师 · 网络工程教研室主任（2019 年起）", "Advisor · Head of Network Engineering Teaching Office (since 2019)"),
            },
            {
                "name": _ml("张渝荣", "Yurong Zhang"),
                "title": _ml("指导老师 · 计算机科学系（2013—2018 年）", "Advisor · Computer Science Department (2013–2018)"),
            },
        ],
        "honors": [
            {"text": _ml("网络安全知识竞赛获属地街道、派出所好评，申报校“十佳品牌活动”", "Anti-fraud contest praised by local authorities; nominated for Top-10 campus brand events")},
            {"text": _ml("单场知识竞赛报名破千，覆盖两校区 14 个院系", "A single knowledge contest drew 1,000+ registrations across 14 schools on two campuses")},
            {"text": _ml("LOL 电竞校队晋级花都区高校友谊赛与技嘉 GTL 联赛", "LOL esports team advanced to the Huadu inter-university friendly and the Gigabyte GTL league")},
            {"text": _ml("义务维修与二级备考课常年服务全校多院系同学", "Free repair clinics and NCRE prep courses serve students across many schools year-round")},
        ],
        "honors_title": _ml("社团荣誉", "Honors"),
        "honors_subtitle": _ml("一路走来的公开记录", "Public milestones along the way"),
    },
})


def _normalize(data: dict[str, Any]) -> dict[str, Any]:
    """去掉历史遗留的 about.contacts 副本。

    页脚、关于页联系方式现在统一由 footer.email / github / qq / wechat / address
    派生，about.contacts 不再读取，避免同一邮箱或地址存两份。
    """
    clean = deepcopy(data)
    about = clean.get("about")
    if isinstance(about, dict):
        about.pop("contacts", None)
    return clean


def _row_data(row: SiteConfig | None) -> dict[str, Any]:
    data = row.data if row and isinstance(row.data, dict) and row.data else DEFAULT_SITE_CONFIG
    # 库里的历史数据只填了中文四地与 en-gb；出口处统一补齐其余语种，
    # 避免公开接口与后台编辑页继续把简体中文当成日/韩/欧语兜底。
    return apply_locale_enrich(_normalize(data))


def _preserve_contacts(defaults: dict[str, Any], current: dict[str, Any]) -> dict[str, Any]:
    """恢复默认只重置文案，不覆盖管理员维护的部署字段。

    邮箱 / 地址 / GitHub / QQ / 微信 / 源码仓库属于部署环境数据，服务器迁移
    或换校区时应保留原值，不能因为一次“恢复默认”被清空。
    """
    restored = deepcopy(defaults)
    current_footer = current.get("footer") if isinstance(current.get("footer"), dict) else {}
    for key in ("email", "address", "github", "qq", "wechat", "icp"):
        if key in current_footer:
            restored["footer"][key] = current_footer[key]
    current_brand = current.get("brand") if isinstance(current.get("brand"), dict) else {}
    if "repo_url" in current_brand:
        restored["brand"]["repo_url"] = current_brand["repo_url"]
    return restored


@public_router.get("", response_model=SiteConfigOut)
async def get_site_config(
    response: Response,
    db: AsyncSession = Depends(get_db, scope="function"),
):
    response.headers["Cache-Control"] = "no-store, max-age=0"
    row = await db.get(SiteConfig, 1)
    data = _row_data(row)
    # 桌宠运营设置与站点文案共用一行 JSON，但模型网关、系统提示词不能公开。
    data.pop("pet", None)
    return SiteConfigOut(data=data, updated_at=row.updated_at if row else None)


@admin_router.get("", response_model=SiteConfigOut)
async def admin_get_site_config(
    user: dict = Depends(require_permission("content", "view")),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    row = await db.get(SiteConfig, 1)
    return SiteConfigOut(data=_row_data(row), updated_at=row.updated_at if row else None)


@admin_router.put("", response_model=SiteConfigOut)
async def admin_update_site_config(
    req: SiteConfigUpdate,
    request: Request,
    user: dict = Depends(require_permission("content", "manage")),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    row = await db.get(SiteConfig, 1)
    if row is None:
        row = SiteConfig(id=1)
        db.add(row)
    new_data = dict(req.data)
    current = _row_data(row)
    # 站点内容编辑器不认识 pet 键；不显式保留会在保存文案时把桌宠设置清空。
    if "pet" in current and "pet" not in new_data:
        new_data["pet"] = current["pet"]
    row.data = new_data
    row.updated_by = ctx_uid(user)
    log_action(db, user, "site_config.update", target="site_config:1", ip=get_client_ip(request))
    await db.commit()
    await db.refresh(row)
    return SiteConfigOut(data=_row_data(row), updated_at=row.updated_at)


@admin_router.post("/reset", response_model=SiteConfigOut)
async def admin_reset_site_config(
    request: Request,
    user: dict = Depends(require_permission("content", "manage")),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    row = await db.get(SiteConfig, 1)
    if row is None:
        row = SiteConfig(id=1)
        db.add(row)
    current = _row_data(row)
    restored = _preserve_contacts(DEFAULT_SITE_CONFIG, current)
    if "pet" in current:
        restored["pet"] = current["pet"]
    row.data = restored
    row.updated_by = ctx_uid(user)
    log_action(db, user, "site_config.reset", target="site_config:1", ip=get_client_ip(request))
    await db.commit()
    await db.refresh(row)
    return SiteConfigOut(data=_row_data(row), updated_at=row.updated_at)
