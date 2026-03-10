/**
 * Batch update gaza.json with photos found from source articles.
 * Run: node scripts/update-gaza-photos.mjs
 */
import { readFileSync, writeFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_FILE = join(__dirname, "..", "src", "data", "victims", "gaza.json");

// Map of victim name -> photo URL
const PHOTO_MAP = {
  // === CBS News: 6 hostages ===
  "Hersh Goldberg-Polin": "https://assets3.cbsnewsstatic.com/hub/i/r/2024/09/01/6c2364c6-ceab-4a63-a314-ec852136be4d/thumbnail/620x413/48a5740c49c32a34fac0e814a4701edb/ap24245188530893.jpg",
  "Eden Yerushalmi": "https://assets1.cbsnewsstatic.com/hub/i/r/2024/09/01/ba6dd171-9bfb-4bbb-9412-a886c076dad5/thumbnail/620x646/0ac7c328c039cccb39b4a2008607ccf8/ap24245188572827.jpg",
  "Carmel Gat": "https://assets1.cbsnewsstatic.com/hub/i/r/2024/09/01/7ae05ac0-4722-4046-baa6-520382f402c8/thumbnail/620x1361/e3b5655886dd2b240e7e5e6139398769/ap24245188553163.jpg",
  "Alex Lobanov": "https://assets1.cbsnewsstatic.com/hub/i/r/2024/09/01/a4623990-c949-42ce-9ca5-fc2d20441e79/thumbnail/620x646/4bb184b59553a2caf96bb89b0004b5ca/ap24245188536561.jpg",
  "Almog Sarusi": "https://assets1.cbsnewsstatic.com/hub/i/r/2024/09/01/e8a5c198-d10b-40f7-b602-1f325f82a6cb/thumbnail/620x620/33c5101204ce31d133477c245cda2de7/ap24245188578865.jpg",
  "Ori Danino": "https://assets3.cbsnewsstatic.com/hub/i/r/2024/09/01/e5129596-735e-4e3e-92f2-505d4ca4f7c8/thumbnail/620x620/fc5dec4deab41747f9ecf99881998c4b/ap24245188531036.jpg",

  // === MSF / Doctors Without Borders: 15 staff ===
  "Abed El Hameed Qaradaya": "https://www.doctorswithoutborders.org/sites/default/files/styles/standout_mbt_553_519/public/image_base_media/2025/10/MSB249183.jpg",
  "Omar Hayek": "https://www.doctorswithoutborders.org/sites/default/files/styles/standout_mbt_553_519/public/Omar%20Hayek%20.jpeg",
  "Hussein Alnajjar": "https://www.doctorswithoutborders.org/sites/default/files/styles/standout_mbt_553_519/public/Hussein-Alnajjar-1.png",
  "Abdullah Hammad": "https://www.doctorswithoutborders.org/sites/default/files/styles/standout_mbt_553_519/public/MSB238250.png",
  "Hussam Al Louou": "https://www.doctorswithoutborders.org/sites/default/files/styles/standout_mbt_553_519/public/Hussam%20Al%20Loulou_inline.png",
  "Alaa Abd-Elsalam Ali Okal": "https://www.doctorswithoutborders.org/sites/default/files/styles/standout_mbt_553_519/public/Alaa%20Abd-Elsalam%20Ali%20Okal%20_0.jpg",
  "Bilal Okal": "https://www.doctorswithoutborders.org/sites/default/files/styles/standout_mbt_553_519/public/Bilal_Okal.png",
  "Hasan Suboh": "https://www.doctorswithoutborders.org/sites/default/files/styles/standout_mbt_553_519/public/Hasan%20Suboh_0.png",
  "Nasser Hamdi Abdelatif Al Shalfouh": "https://www.doctorswithoutborders.org/sites/default/files/styles/standout_mbt_553_519/public/Nasser%20Hamdi%20Abdelatif%20Al%20Shalfouh_1.png",
  "Fadi Al-Wadiya": "https://www.doctorswithoutborders.org/sites/default/files/styles/standout_mbt_553_519/public/Fadi-Al-Wadiya.png",
  "Reem Abu Lebdeh": "https://www.doctorswithoutborders.org/sites/default/files/styles/standout_mbt_553_519/public/Reem%20%282%29.png",
  "Mahmoud Abu Nujaila": "https://www.doctorswithoutborders.org/sites/default/files/styles/standout_mbt_553_519/public/Mahmoud%20Abu%20Nujaila_0.png",
  "Ahmad Al-Sahar": "https://www.doctorswithoutborders.org/sites/default/files/styles/standout_mbt_553_519/public/Ahmad%20Al%20Sahar_0.png",
  "Ziad Al-Tatari": "https://www.doctorswithoutborders.org/sites/default/files/styles/standout_mbt_553_519/public/Alaa%20Al%20Shawa_0.png",
  "Mohammed Al Ahel": "https://www.doctorswithoutborders.org/sites/default/files/styles/standout_mbt_553_519/public/Mohammed%20Al%20Ahel_0.png",

  // === GUFSJP: 21 scholars (matching our data entries) ===
  "Sufian Tayeh": "https://gufsjp.org/wp-content/uploads/2024/04/sufian-tayeh-poster.jpg",
  "Said Al-Zubda": "https://gufsjp.org/wp-content/uploads/2024/04/said-al-zubda-poster.jpg",
  "Muhammad Eid Shabir": "https://gufsjp.org/wp-content/uploads/2024/04/muhammad-eid-shabir-poster.jpg",
  "Ibrahim al-Astal": "https://gufsjp.org/wp-content/uploads/2024/04/ibrahim-hussein-al-astal-poster.jpg",
  "Khitam Al-Wasifi": "https://gufsjp.org/wp-content/uploads/2024/04/khitam-al-wasifi-poster.jpg",
  "Omar Saleh Farwana": "https://gufsjp.org/wp-content/uploads/2024/04/omar-saleh-farwana-poster.jpg",
  "Adham Hassouna": "https://gufsjp.org/wp-content/uploads/2024/04/adham-hassouna-poster.jpg",
  "Ahmed Mahmoud Al-Qara": "https://gufsjp.org/wp-content/uploads/2024/04/ahmed-mahmoud-al-qara-poster.jpg",
  "Nesma Abu Shaira": "https://gufsjp.org/wp-content/uploads/2024/04/nesma-abu-shaira-poster.jpg",
  "Abdel Nasser Al-Saqqa": "https://gufsjp.org/wp-content/uploads/2024/04/abdel-nasser-al-saqqa-poster.jpg",
  "Fadel Abu Hein": "https://gufsjp.org/wp-content/uploads/2024/04/fadel-abu-hein-poster.jpg",
  "Nidal Qudura": "https://gufsjp.org/wp-content/uploads/2024/04/nidal-qudura-poster.jpg",
  "Islam Suleiman Haboush": "https://gufsjp.org/wp-content/uploads/2024/04/islam-haboush-poster.jpg",
  "Nahed Al-Rafati": "https://gufsjp.org/wp-content/uploads/2024/04/nahed-al-rafati-poster.jpg",
  "Amin Al-Bahtiti": "https://gufsjp.org/wp-content/uploads/2024/04/dr.-amin-al-bahtiti-poster.jpg",
  "Sirin Al-Attar": "https://gufsjp.org/wp-content/uploads/2024/04/sirin-al-attar-poster.jpg",
  "Jamila Al-Shanti": "https://gufsjp.org/wp-content/uploads/2024/04/jamila-al-shanti-poster.jpg",
  "Sherif Al-Asali": "https://gufsjp.org/wp-content/uploads/2024/04/sherif-al-asali-poster.jpg",
  "Ahmad Hamdi Abo Absa": "https://gufsjp.org/wp-content/uploads/2024/04/ahmad-hamdi-abo-absa-poster.jpg",
  "Shaher Yusuf Yaghi": "https://gufsjp.org/wp-content/uploads/2024/04/shaher-yusuf-yaghi-poster.jpg",
  "Rafet Lobad": "https://gufsjp.org/wp-content/uploads/2024/04/rafet-lobad-poster.jpg",
  "Hazem Al-Jamali": "https://gufsjp.org/wp-content/uploads/2024/04/hazem-al-jamali-poster.jpg",
  "Tareq Thabet": "https://gufsjp.org/wp-content/uploads/2024/04/tareq-thabet-poster.jpg",
  "Doaa Ahmed Al-Masri": "https://gufsjp.org/wp-content/uploads/2024/04/doaa-al-masri-poster.jpg",
  "Khalil Abu Yahia": "https://gufsjp.org/wp-content/uploads/2024/04/khalil-abu-yahya-poster.jpg",
  "Ismail Abu Saada": "https://gufsjp.org/wp-content/uploads/2024/04/ismail-abu-saada-poster.jpg",

  // === Wikipedia: individual portraits ===
  "Ofir Libstein": "https://upload.wikimedia.org/wikipedia/commons/4/46/Ofir_Libstein_in_Sderot%2C_August_2022_%28ABG_5177%29_%28cropped%29.jpeg",
  "Aner Shapira": "https://upload.wikimedia.org/wikipedia/he/d/dd/%D7%A2%D7%A0%D7%A8_%D7%A9%D7%A4%D7%99%D7%A8%D7%90.jpg",
  "Shiri Bibas": "https://upload.wikimedia.org/wikipedia/commons/a/a7/Bibas_family_1.jpg",
  "Ariel Bibas": "https://upload.wikimedia.org/wikipedia/commons/a/a7/Bibas_family_1.jpg",
  "Kfir Bibas": "https://upload.wikimedia.org/wikipedia/commons/a/a7/Bibas_family_1.jpg",
  "Itay Chen": "https://upload.wikimedia.org/wikipedia/commons/9/94/Itay_Chen.jpg",

  // === Al Jazeera: journalists ===
  "Samer Abudaqa": "https://www.aljazeera.com/wp-content/uploads/2023/12/Samer-Abudaqa2-1702665948.png",
  "Hamza al-Dahdouh": "https://www.aljazeera.com/wp-content/uploads/2023/10/Screenshot-2023-10-26-at-4.22.26-PM-copy-1698336607.jpg",
  "Ismail al-Ghoul": "https://www.aljazeera.com/wp-content/uploads/2024/07/GI8pa5NXEAaK6j0-1710767888-1722437834.jpeg",
  "Ahmed al-Louh": "https://network.aljazeera.net/sites/default/files/press/2024/Ahmed%20Al-Louh%203.png",
  "Mohammad Salama": "https://www.aljazeera.com/wp-content/uploads/2025/08/2025-08-25T141653Z_2042552785_RC2EEGA2B0GG_RTRMADP_3_ISRAEL-PALESTINIANS-GAZA-JOURNALISTS-1-1756133473.jpg",
  "Mariam Abu Daqqa": "https://www.aljazeera.com/wp-content/uploads/2025/08/ap_68add6f26e3ad-1756223218.jpg",
  "Moaz Abu Taha": "https://www.aljazeera.com/wp-content/uploads/2025/08/afp_68add8d14053-1756223697.jpg",
  "Ahmed Abu Aziz": "https://www.aljazeera.com/wp-content/uploads/2025/08/reuters_68add56d-1756222829.jpg",
  "Anas al-Sharif": "https://www.aljazeera.com/wp-content/uploads/2025/08/482087696_122115338210824490_8377497112502134896_n-1-1754891094.jpg",
  "Mohammed Qreiqeh": "https://www.aljazeera.com/wp-content/uploads/2025/08/524344992_122094082220964439_4912362907669017257_n-1-1754892225.jpg",
  "Ibrahim Zaher": "https://www.aljazeera.com/wp-content/uploads/2025/08/530248263_2275904012829946_3593356327141700856_n-1-1754893969.jpg",
  "Mohammed Noufal": "https://www.aljazeera.com/wp-content/uploads/2025/08/GyB1vl8X0AADPpb-1-1754893981.jpg",
  "Shireen Abu Akleh": "https://www.aljazeera.com/wp-content/uploads/2022/09/000_329V4NM.jpg",

  // === Other sources: journalists, doctors, hostages ===
  "Hisham Al-Nawajah": "https://ourgaza.com/_astro/hishamAl-Nawajha__1.Bt13sW7V_Z10xdyF.webp",
  "Hilmi al-Faqaawi": "https://www.aljazeera.com/wp-content/uploads/2025/04/488885348_1046126611035569_2010443561536431857_n-1744039668.jpg",
  "Moamen Aliwa": "https://stopmurderingjournalists.com/storage/cEiyv7fXahCZxSjbKZa5mjgeix7OY7us1SkgWjOi.png",
  "Mahmoud al-Dahdouh": "https://www.aljazeera.com/wp-content/uploads/2023/10/%D9%85%D8%AD%D9%85%D9%88%D8%AF-%D8%A7%D9%84%D8%AF%D8%AD%D8%AF%D9%88%D8%AD-%D8%B4%D9%87%D9%8A%D8%AF-copy-1698336549.jpg",
  "Hammam Alloh": "https://frontlinedefenders.org/sites/default/files/hammam_alloh.jpg",
  "Khaled al-Madhoun": "https://manassa.news/sites/default/files/styles/lead_image_small/public/photobank/2025/33ab8270-1092-4bd9-b450-d69479e9ccc0.jpg.webp?itok=S4pzCM34",
};

// Load, update, write
const data = JSON.parse(readFileSync(DATA_FILE, "utf-8"));
let updated = 0;

for (const victim of data) {
  if (victim.photo) continue; // already has photo
  const url = PHOTO_MAP[victim.name];
  if (url) {
    victim.photo = url;
    updated++;
    console.log(`  + ${victim.id}: ${victim.name}`);
  }
}

writeFileSync(DATA_FILE, JSON.stringify(data, null, 2) + "\n");
console.log(`\nUpdated ${updated} entries in gaza.json`);
