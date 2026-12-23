/**
 * Written after the v1.0.0 rules were frozen in a commit, and measured once. The
 * rules must not be tuned on it. Same author as the rules, so it is not fully
 * independent: treat the figures as an upper bound.
 */
import type { Paper } from './unseen-papers'

export const FINAL_SET: Paper[] = [
  { name: 'seafarer book', categories: ['Identity'], expiry: '2031-05-11', text: "SEAMAN'S DISCHARGE BOOK\nHolder: Ravi Sample\nRank: Deck cadet\nBook valid till 11 May 2031" },
  { name: 'student visa', categories: ['Identity'], expiry: '2027-08-31', text: 'ENTRY CLEARANCE\nType: study\nHolder: Mina Example\nValid from 1 September 2026\nValid until 31 August 2027' },
  { name: 'press card', categories: ['Identity', 'Personal', 'Other'], expiry: '2027-12-31', text: 'PRESS ACCREDITATION\nBearer is an accredited reporter\nName: J. Tester\nExpires 31/12/2027' },
  { name: 'domicile', categories: ['Identity', 'Personal'], expiry: null, text: 'DOMICILE CERTIFICATE\nThis certifies that Anil Sample has been living in Lakeside district for fifteen years\nTahsildar office, 4 March 2025' },
  { name: 'tyre invoice', categories: ['Vehicle', 'Finance'], expiry: null, text: 'Wheel Care Centre\nTax invoice 2201\n4 x radial tubeless 185/65 R15\nWheel alignment and balancing\nTotal 21,400' },
  { name: 'permit', categories: ['Vehicle'], expiry: '2030-10-14', text: 'CONTRACT CARRIAGE PERMIT\nMotor cab XX09 C 7777\nRoute: whole of the state\nPermit valid from 15/10/2025 to 14/10/2030' },
  { name: 'ev charging', categories: ['Vehicle', 'Finance'], expiry: null, text: 'Charging session summary\nElectric scooter XX03 EV 1122\nEnergy 2.4 kWh\nAmount 36.00\n2 August 2026' },
  { name: 'driving school', categories: ['Vehicle', 'Education'], expiry: null, text: 'Motor Driving School\nCertificate that Sara Sample has completed 21 days of practical instruction in driving a light motor vehicle' },
  { name: 'phd award', categories: ['Education'], expiry: null, text: 'This is to notify that the Doctor of Philosophy has been awarded to K. Example for work in soil chemistry\nRegistrar, 12 June 2026' },
  { name: 'school leaving', categories: ['Education'], expiry: null, text: 'SCHOOL LEAVING CERTIFICATE\nName of pupil: T. Sample\nDate of birth: 3 May 2010\nConduct: good\nClass last attended: X' },
  { name: 'library card', categories: ['Education', 'Personal', 'Other'], expiry: '2027-05-31', text: 'College Library Borrower Card\nMember: Priya Tester\nIssue limit 4 books\nValid upto 31-05-2027' },
  { name: 'syllabus', categories: ['Education'], expiry: null, text: 'Course outline\nData Structures, third semester\nUnit 1 arrays and lists\nUnit 2 trees\nInternal assessment 40 marks' },
  { name: 'rent receipt', categories: ['Finance', 'Personal'], expiry: null, text: 'RENT RECEIPT\nReceived from Lee Sample the sum of 12,000 towards rent of house no 5 for November 2026\nSignature of landlord' },
  { name: 'insurance of deposit', categories: ['Finance'], expiry: '2029-01-09', text: 'Term deposit advice\nPrincipal 2,00,000\nRate of interest 7.1% per annum\nMaturity date 09/01/2029\nMaturity amount 2,46,800' },
  { name: 'gst return', categories: ['Finance'], expiry: null, text: 'Acknowledgement of monthly return\nGSTIN 00TEST0000T0Z0\nTax period: October 2026\nFiled on 19 November 2026' },
  { name: 'salary revision', categories: ['Finance', 'Personal'], expiry: null, text: 'Revision of compensation\nWith effect from 1 April 2026 your basic pay is revised to 52,000 per month. House rent allowance is 40 percent of basic.' },
  { name: 'wifi bill', categories: ['Finance', 'Personal'], expiry: null, text: 'Broadband tax invoice\nPlan 100 Mbps unlimited\nRental 799.00\nPay before 15 December 2026 to avoid late fee' },
  { name: 'x ray', categories: ['Medical'], expiry: null, text: 'Radiograph of left wrist, two views\nNo fracture seen. Joint spaces are preserved.\nReported by the duty radiologist' },
  { name: 'physio', categories: ['Medical'], expiry: null, text: 'Physiotherapy plan\nLower back pain\n10 sessions of traction and core strengthening\nReview after two weeks' },
  { name: 'death summary', categories: ['Medical'], expiry: null, text: 'Admission and discharge record\nWard 4, bed 12\nAdmitted with dengue, platelet count low\nDischarged in stable condition on 8 September 2026' },
  { name: 'organ pledge', categories: ['Medical', 'Personal', 'Identity'], expiry: null, text: 'ORGAN DONOR PLEDGE\nI wish to donate my eyes and kidneys after death\nBlood group B+\nWitnessed by next of kin' },
  { name: 'sanitiser', categories: ['Medical', 'Other'], expiry: '2027-04-30', text: 'Antiseptic solution 500 ml\nFor external use only\nMFG 05/2025\nUse before 04/2027' },
  { name: 'home policy', categories: ['Insurance'], expiry: '2028-06-30', text: 'Householder package\nSections: building, contents, burglary\nAnnual premium 4,100\nRisk period: 01/07/2027 to 30/06/2028' },
  { name: 'pet cover', categories: ['Insurance'], expiry: '2027-02-27', text: 'Pet insurance certificate\nDog: Bruno, 3 years\nVet fees covered up to 30,000\nCover ends 27 February 2027' },
  { name: 'premium receipt', categories: ['Insurance', 'Finance'], expiry: null, text: 'Renewal premium receipt\nLife plan 77-2210\nReceived 18,450\nNext premium falls due 3 March 2027' },
  { name: 'crop cover', categories: ['Insurance'], expiry: '2027-03-31', text: 'Crop insurance acknowledgement\nFarmer: D. Sample\nPaddy, 2 acres\nSum insured 60,000\nCoverage till 31 March 2027' },
  { name: 'adoption', categories: ['Personal'], expiry: null, text: 'ADOPTION ORDER\nThe court declares the child to be the lawful child of the adoptive parents\n14 July 2026' },
  { name: 'gym', categories: ['Personal', 'Other'], expiry: '2027-07-04', text: 'Fitness club membership\nMember: Jo Tester\nPlan: annual\nYour access lapses after 4 July 2027' },
  { name: 'partnership', categories: ['Personal', 'Finance'], expiry: null, text: 'DEED OF PARTNERSHIP\nMade on 2 May 2026 between the first partner and the second partner who agree to share profits equally' },
  { name: 'warranty tv', categories: ['Personal', 'Other'], expiry: '2028-11-19', text: 'Television warranty card\nModel LX-43\nPurchased 20 November 2026\nPanel warranty until 19 November 2028' },
  { name: 'domain', categories: ['Other', 'Finance'], expiry: '2027-09-12', text: 'Domain registration confirmation\nexample-sample.test\nRegistered 12 September 2026\nRenews or expires on 12 September 2027' },
  { name: 'event pass', categories: ['Other', 'Personal'], expiry: null, text: 'MUSIC FESTIVAL\nDay pass, gate 3\n28 February 2027, doors 4 pm\nNo re-entry' },
  { name: 'recipe', categories: ['Other'], expiry: null, text: 'Lemon rice\nTemper mustard seeds and curry leaves, add turmeric, fold in cooked rice and finish with lemon juice' },
  { name: 'meeting notes', categories: ['Other'], expiry: null, text: 'Minutes, 3 December 2026\nAgreed to repaint the stairwell\nNext meeting 7 January 2027' },
  { name: 'story', categories: ['Other'], expiry: null, text: 'The kite would not rise that morning, and Uncle said the wind had gone to visit relatives in the hills.' },
]
