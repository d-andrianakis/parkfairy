import { renderEmail, sentenceWith } from './layout.js';
import { OWNER_EMAIL_COPY, type OwnerEmailLocale } from './owner-emails.js';
import type { OutgoingEmail } from './transport.js';

/** Two to the driver, two to the listing's owner (decision #36). */
export const BOOKING_EMAIL_KINDS = [
  'booking-confirmed',
  'booking-cancelled',
  // A payment that couldn't book the space (too late for it, or for a hold let go: #3).
  'booking-payment-refunded',
  // To the driver, as a reminder (5A.3): a couple of hours before the stay, and shortly before it ends.
  'booking-starting-soon',
  'booking-ending-soon',
  // To the driver who found a car in their space (5A.4): moved to another, or refunded in full (#88).
  'booking-space-occupied',
  // Request-to-book (5A.8), to the driver: the request sent, declined by an owner, or unanswered in time.
  'booking-request-sent',
  'booking-request-declined',
  'booking-request-expired',
  // To each who runs a request listing (#95): a driver's request to answer.
  'booking-requested',
  'booking-received',
  'booking-cancelled-by-driver',
  // To each owner: a driver found a car in their space (5A.4). The earlier stay may have overrun.
  'booking-space-occupied-reported',
  // To each owner: an imported calendar (5A.7) now has an event over a booking that stands.
  'calendar-import-conflict',
  // To the primary owner, when a co-owner or a manager called a booking off (#69).
  'booking-cancelled-by-team',
  // To a booking's owners: support called it off, with the driver refunded in full (#82); and who
  // bears a lost dispute over it, as support decided (#83).
  'booking-cancelled-by-staff',
  'dispute-parkfairy-bears',
  'dispute-owners-bear',
] as const;
export type BookingEmailKind = (typeof BOOKING_EMAIL_KINDS)[number];

/** What the outbox keeps about a booking: no names of people, no plate. */
export interface BookingEmailFacts {
  id: string;
  listingId: string;
  reference: string;
  address: string | null;
  /** The language the owner wrote the listing in, for `lang` on their words. */
  contentLocale?: string | undefined;
  spaceLabel: string;
  /** ISO instants, written out in the reader's language and the listing's zone. */
  start: string;
  end: string;
  timeZone: string;
  totalMinor: number;
  currency: string;
  refundMinor?: number | undefined;
  cancelledBy?: 'driver' | 'owner' | undefined;
  /** For the primary's email about a cancellation by their team: the role, never a name. */
  cancelledByRole?: 'co_owner' | 'manager' | undefined;
  /** Occupied-space emails (5A.4): how it ended for the driver, and the space that was taken. */
  occupiedOutcome?: 'moved' | 'refunded' | undefined;
  occupiedSpaceLabel?: string | undefined;
  /** Requests (5A.8): until when the owners may answer (ISO), and why one was declined. */
  answerBy?: string | undefined;
  declineReason?: string | undefined;
}

/** Why a request ended unbooked (`REQUEST_END_REASONS` in contracts), as the driver reads it. */
type DeclineReasonCopy = Record<
  'space_unavailable' | 'vehicle_wont_fit' | 'other' | 'no_answer' | 'listing_unavailable',
  string
>;

interface BookingEmailCopy {
  subject: (reference: string, listing: string) => string;
  heading: string;
  body: (listing: string) => string;
  action: string;
  note: string;
}

type Variant =
  | Exclude<BookingEmailKind, 'booking-cancelled-by-team' | 'booking-space-occupied'>
  | 'booking-space-moved'
  | 'booking-space-refunded'
  | 'booking-cancelled-by-owner'
  | 'booking-cancelled-by-manager'
  | 'booking-cancelled-by-co-owner'
  // A request declined because support took the listing down (5A.8): not the owner's doing.
  | 'booking-request-unavailable';

interface BookingEmailCatalog {
  labels: {
    listing: string;
    address: string;
    space: string;
    when: string;
    reference: string;
    total: string;
    refund: string;
    answerBy: string;
    reason: string;
  };
  reasons: DeclineReasonCopy;
  /** A booking whose listing has lost its name since: only on a listing sent back. */
  unnamed: string;
  /** For the owner's emails; the driver's keep the site's own. */
  ownerFooter: string;
  driverFooter: string;
  kinds: Record<Variant, BookingEmailCopy>;
}

/**
 * The worker sends these, so they live here like the owner emails. Formal "you" in Greek; listed
 * for the native-speaker pass in progress.md. Listing names are the owner's own text.
 */
export const BOOKING_EMAIL_COPY: Record<OwnerEmailLocale, BookingEmailCatalog> = {
  el: {
    labels: {
      listing: 'Χώρος στάθμευσης',
      address: 'Διεύθυνση',
      space: 'Θέση',
      when: 'Άφιξη και αναχώρηση',
      reference: 'Κωδικός κράτησης',
      total: 'Σύνολο',
      refund: 'Επιστροφή χρημάτων',
      answerBy: 'Απάντηση έως (ώρα Ελλάδας)',
      reason: 'Λόγος',
    },
    reasons: {
      space_unavailable: 'Η θέση δεν είναι διαθέσιμη εκείνες τις ώρες',
      vehicle_wont_fit: 'Το όχημα δεν χωράει στη θέση',
      other: 'Άλλος λόγος',
      no_answer: 'Δεν δόθηκε απάντηση εγκαίρως',
      listing_unavailable: 'Ο χώρος δεν δέχεται πλέον κρατήσεις',
    },
    unnamed: 'Χώρος στάθμευσης χωρίς όνομα',
    ownerFooter: OWNER_EMAIL_COPY.el.footer,
    driverFooter:
      'Parkfairy. Λαμβάνετε αυτό το μήνυμα επειδή κάνατε κράτηση χώρου στάθμευσης στον ιστότοπό μας.',
    kinds: {
      'booking-confirmed': {
        subject: (reference) => `Η κράτησή σας επιβεβαιώθηκε (${reference})`,
        heading: 'Η κράτησή σας επιβεβαιώθηκε',
        body: (listing) => `Η θέση σας στον χώρο «${listing}» είναι κρατημένη.`,
        action: 'Δείτε την κράτηση',
        note: 'Αν σας ζητηθεί, δείξτε τον κωδικό κράτησης. Μπορείτε να ακυρώσετε από τη σελίδα της κράτησης, με τους όρους ακύρωσης του χώρου.',
      },
      'booking-cancelled': {
        subject: (reference) => `Η κράτησή σας ακυρώθηκε (${reference})`,
        heading: 'Η κράτησή σας ακυρώθηκε',
        body: (listing) => `Ακυρώσατε την κράτησή σας στον χώρο «${listing}».`,
        action: 'Δείτε την κράτηση',
        note: 'Η θέση δεν είναι πλέον κρατημένη για εσάς. Τυχόν επιστροφή χρημάτων γίνεται στην κάρτα με την οποία πληρώσατε· μπορεί να χρειαστούν μερικές ημέρες για να φανεί στην κίνηση της κάρτας ή της τράπεζάς σας.',
      },
      'booking-cancelled-by-owner': {
        subject: (reference) => `Η κράτησή σας ακυρώθηκε (${reference})`,
        heading: 'Ο ιδιοκτήτης ακύρωσε την κράτησή σας',
        body: (listing) =>
          `Ο ιδιοκτήτης του χώρου «${listing}» αναγκάστηκε να ακυρώσει την κράτησή σας. Θα σας επιστραφεί ολόκληρο το ποσό.`,
        action: 'Δείτε την κράτηση',
        note: 'Λυπούμαστε για την αναστάτωση. Τα χρήματα επιστρέφονται στην κάρτα με την οποία πληρώσατε· μπορεί να χρειαστούν μερικές ημέρες για να φανούν στην κίνηση της κάρτας ή της τράπεζάς σας. Μπορείτε να αναζητήσετε άλλον χώρο στο Parkfairy.',
      },
      'booking-payment-refunded': {
        subject: (reference) => `Τα χρήματά σας επιστρέφονται (${reference})`,
        heading: 'Τα χρήματά σας επιστρέφονται',
        body: (listing) =>
          `Δεν ήταν δυνατό να γίνει η κράτηση στον χώρο «${listing}» με αυτή την πληρωμή, γι’ αυτό σας επιστρέφεται ολόκληρο το ποσό.`,
        action: 'Δείτε την κράτηση',
        note: 'Μπορεί να χρειαστούν μερικές ημέρες για να φανεί στην κίνηση της κάρτας ή της τράπεζάς σας.',
      },
      'booking-starting-soon': {
        subject: (reference) => `Η στάθμευσή σας ξεκινά σύντομα (${reference})`,
        heading: 'Η στάθμευσή σας ξεκινά σύντομα',
        body: (listing) => `Σε λίγο ξεκινά η στάθμευσή σας στον χώρο «${listing}».`,
        action: 'Ανοίξτε την κάρτα κράτησης',
        note: 'Στην κάρτα κράτησης βλέπετε τον κωδικό κράτησης και τις οδηγίες πρόσβασης, και μπορείτε να την κρατήσετε διαθέσιμη χωρίς σύνδεση.',
      },
      'booking-ending-soon': {
        subject: (reference) => `Η στάθμευσή σας λήγει σύντομα (${reference})`,
        heading: 'Η στάθμευσή σας λήγει σύντομα',
        body: (listing) => `Σε λίγο λήγει η στάθμευσή σας στον χώρο «${listing}».`,
        action: 'Δείτε την κράτηση',
        note: 'Αν μείνετε πέρα από την ώρα αναχώρησης, μπορεί να εμποδίσετε τον επόμενο οδηγό και να έχετε επιβάρυνση.',
      },
      'booking-space-moved': {
        subject: (reference) => `Σας μεταφέραμε σε άλλη θέση (${reference})`,
        heading: 'Σας μεταφέραμε σε άλλη θέση',
        body: (listing) =>
          `Η θέση σας στον χώρο «${listing}» ήταν κατειλημμένη. Σας τοποθετήσαμε σε άλλη ελεύθερη θέση του ίδιου χώρου, χωρίς καμία αλλαγή στην τιμή.`,
        action: 'Δείτε την κράτηση',
        note: 'Η νέα θέση φαίνεται παρακάτω και στη σελίδα της κράτησης. Ο ιδιοκτήτης ενημερώθηκε.',
      },
      'booking-space-refunded': {
        subject: (reference) => `Σας επιστρέφεται ολόκληρο το ποσό (${reference})`,
        heading: 'Σας επιστρέφεται ολόκληρο το ποσό',
        body: (listing) =>
          `Η θέση σας στον χώρο «${listing}» ήταν κατειλημμένη και δεν βρέθηκε άλλη ελεύθερη θέση, γι’ αυτό η κράτηση ακυρώθηκε και σας επιστρέφεται ολόκληρο το ποσό.`,
        action: 'Δείτε την κράτηση',
        note: 'Τα χρήματα επιστρέφονται στην κάρτα με την οποία πληρώσατε· μπορεί να χρειαστούν μερικές ημέρες για να φανούν στην κίνηση της κάρτας ή της τράπεζάς σας. Ο ιδιοκτήτης ενημερώθηκε.',
      },
      'booking-space-occupied-reported': {
        subject: (_reference, listing) => `Κατειλημμένη θέση στον χώρο «${listing}»`,
        heading: 'Ένας οδηγός βρήκε τη θέση του κατειλημμένη',
        body: (listing) =>
          `Ένας οδηγός με κράτηση στον χώρο «${listing}» βρήκε ένα αυτοκίνητο στη θέση του. Η θέση που φαίνεται παρακάτω είναι εκείνη που ήταν κατειλημμένη.`,
        action: 'Δείτε τις παλαιότερες κρατήσεις',
        note: 'Ο οδηγός μεταφέρθηκε σε άλλη θέση ή, αν δεν υπήρχε ελεύθερη, του επιστράφηκε ολόκληρο το ποσό. Αν η προηγούμενη κράτηση της θέσης υπέρβηκε τον χρόνο της, μπορείτε να κάνετε «Αναφορά υπέρβασης χρόνου» από τη σελίδα των παλαιότερων κρατήσεων.',
      },
      'calendar-import-conflict': {
        subject: (_reference, listing) =>
          `Ημερολόγιο άλλου ιστότοπου συμπίπτει με κράτηση στον χώρο «${listing}»`,
        heading: 'Ένα ημερολόγιο άλλου ιστότοπου συμπίπτει με κράτηση',
        body: (listing) =>
          `Ένα ημερολόγιο που προστέθηκε για μια θέση στον χώρο «${listing}» έχει πλέον συμβάν την ώρα της κράτησης που φαίνεται παρακάτω. Η κράτηση ισχύει: το Parkfairy δεν ακυρώνει ποτέ κράτηση εξαιτίας άλλου ημερολογίου.`,
        action: 'Δείτε τις κρατήσεις',
        note: 'Αν η θέση κλείστηκε και στον άλλο ιστότοπο, ακυρώστε εσείς μία από τις δύο κρατήσεις. Αν ακυρώσετε εδώ, ο οδηγός παίρνει πίσω ολόκληρο το ποσό.',
      },
      'booking-request-sent': {
        subject: (reference) => `Το αίτημα κράτησής σας στάλθηκε (${reference})`,
        heading: 'Το αίτημά σας στάλθηκε',
        body: (listing) =>
          `Ζητήσατε θέση στον χώρο «${listing}». Ο ιδιοκτήτης θα απαντήσει έως την ώρα που φαίνεται παρακάτω.`,
        action: 'Δείτε το αίτημα',
        note: 'Το ποσό έχει δεσμευτεί στην κάρτα σας και θα χρεωθεί μόνο αν ο ιδιοκτήτης δεχτεί το αίτημα. Αν δεν το δεχτεί ή δεν απαντήσει εγκαίρως, η δέσμευση αίρεται και δεν χρεώνεστε. Θα σας ενημερώσουμε με email.',
      },
      'booking-request-declined': {
        subject: (reference) => `Το αίτημα κράτησής σας δεν έγινε δεκτό (${reference})`,
        heading: 'Το αίτημά σας δεν έγινε δεκτό',
        body: (listing) =>
          `Ο ιδιοκτήτης του χώρου «${listing}» δεν μπόρεσε να δεχτεί το αίτημά σας.`,
        action: 'Δείτε το αίτημα',
        note: 'Δεν χρεωθήκατε. Η δέσμευση του ποσού στην κάρτα σας αίρεται, αλλά μπορεί να χρειαστούν μερικές ημέρες για να φανεί στην κίνηση της κάρτας ή της τράπεζάς σας. Μπορείτε να αναζητήσετε άλλον χώρο στο Parkfairy.',
      },
      'booking-request-unavailable': {
        subject: (reference) => `Το αίτημα κράτησής σας δεν έγινε δεκτό (${reference})`,
        heading: 'Το αίτημά σας δεν έγινε δεκτό',
        body: (listing) =>
          `Ο χώρος «${listing}» δεν δέχεται πλέον κρατήσεις, επομένως το αίτημά σας δεν έγινε δεκτό.`,
        action: 'Δείτε το αίτημα',
        note: 'Δεν χρεωθήκατε. Η δέσμευση του ποσού στην κάρτα σας αίρεται, αλλά μπορεί να χρειαστούν μερικές ημέρες για να φανεί στην κίνηση της κάρτας ή της τράπεζάς σας. Μπορείτε να αναζητήσετε άλλον χώρο στο Parkfairy.',
      },
      'booking-request-expired': {
        subject: (reference) => `Το αίτημα κράτησής σας έληξε (${reference})`,
        heading: 'Το αίτημά σας έληξε',
        body: (listing) =>
          `Ο ιδιοκτήτης του χώρου «${listing}» δεν απάντησε εγκαίρως στο αίτημά σας.`,
        action: 'Δείτε το αίτημα',
        note: 'Δεν χρεωθήκατε. Η δέσμευση του ποσού στην κάρτα σας αίρεται, αλλά μπορεί να χρειαστούν μερικές ημέρες για να φανεί στην κίνηση της κάρτας ή της τράπεζάς σας. Μπορείτε να αναζητήσετε άλλον χώρο στο Parkfairy.',
      },
      'booking-requested': {
        subject: (_reference, listing) => `Αίτημα κράτησης για τον χώρο «${listing}»`,
        heading: 'Ένας οδηγός ζητά να κλείσει θέση',
        body: (listing) =>
          `Ένας οδηγός ζητά θέση στον χώρο «${listing}». Απαντήστε έως την ώρα που φαίνεται παρακάτω, αλλιώς το αίτημα λήγει.`,
        action: 'Απαντήστε στο αίτημα',
        note: 'Το όνομα του οδηγού και ο αριθμός κυκλοφορίας του αυτοκινήτου είναι στη σελίδα των κρατήσεων. Αν δεχτείτε, ο οδηγός χρεώνεται και η κράτηση επιβεβαιώνεται· αν όχι, δεν χρεώνεται τίποτα.',
      },
      'booking-received': {
        subject: (_reference, listing) => `Νέα κράτηση για τον χώρο «${listing}»`,
        heading: 'Έχετε νέα κράτηση',
        body: (listing) => `Ένας οδηγός έκλεισε θέση στον χώρο «${listing}».`,
        action: 'Δείτε τις κρατήσεις',
        note: 'Το όνομα του οδηγού και ο αριθμός κυκλοφορίας του αυτοκινήτου είναι στη σελίδα των κρατήσεων.',
      },
      'booking-cancelled-by-driver': {
        subject: (_reference, listing) => `Ακυρώθηκε κράτηση για τον χώρο «${listing}»`,
        heading: 'Ακυρώθηκε μια κράτηση',
        body: (listing) =>
          `Ένας οδηγός ακύρωσε μια κράτηση στον χώρο «${listing}». Η θέση είναι ξανά ελεύθερη για εκείνες τις ώρες.`,
        action: 'Δείτε τις κρατήσεις',
        note: 'Δεν χρειάζεται να κάνετε κάτι.',
      },
      'booking-cancelled-by-manager': {
        subject: (_reference, listing) => `Διαχειριστής ακύρωσε κράτηση για τον χώρο «${listing}»`,
        heading: 'Ένας διαχειριστής ακύρωσε μια κράτηση',
        body: (listing) =>
          `Ένας διαχειριστής του χώρου «${listing}» ακύρωσε μια κράτηση. Ο οδηγός ενημερώθηκε και του επιστρέφεται ολόκληρο το ποσό.`,
        action: 'Δείτε τους διαχειριστές',
        note: 'Στη σελίδα των ιδιοκτητών βλέπετε ποιοι διαχειρίζονται τον χώρο. Αν δεν το περιμένατε, μπορείτε να αφαιρέσετε τον διαχειριστή από εκεί.',
      },
      'booking-cancelled-by-co-owner': {
        subject: (_reference, listing) => `Συνιδιοκτήτης ακύρωσε κράτηση για τον χώρο «${listing}»`,
        heading: 'Ένας συνιδιοκτήτης ακύρωσε μια κράτηση',
        body: (listing) =>
          `Ένας συνιδιοκτήτης του χώρου «${listing}» ακύρωσε μια κράτηση. Ο οδηγός ενημερώθηκε και του επιστρέφεται ολόκληρο το ποσό.`,
        action: 'Δείτε τους ιδιοκτήτες',
        note: 'Στη σελίδα των ιδιοκτητών βλέπετε ποιοι έχουν πρόσβαση στον χώρο.',
      },
      'booking-cancelled-by-staff': {
        subject: (_reference, listing) => `Η υποστήριξη ακύρωσε κράτηση για τον χώρο «${listing}»`,
        heading: 'Η υποστήριξη ακύρωσε μια κράτηση',
        body: (listing) =>
          `Η υποστήριξη του Parkfairy ακύρωσε μια κράτηση για τον χώρο «${listing}». Ο οδηγός ενημερώθηκε και θα λάβει πλήρη επιστροφή χρημάτων.`,
        action: 'Δείτε τις κρατήσεις',
        note: 'Δεν θα λάβετε μερίδιο γι’ αυτή την κράτηση. Αν έχετε απορίες, επικοινωνήστε με την υποστήριξη του Parkfairy.',
      },
      'dispute-parkfairy-bears': {
        subject: (reference) => `Το μερίδιό σας από την κράτηση ${reference} θα σταλεί κανονικά`,
        heading: 'Το μερίδιό σας θα σταλεί κανονικά',
        body: (listing) =>
          `Η τράπεζα του οδηγού αμφισβήτησε την πληρωμή μιας κράτησης για τον χώρο «${listing}» και η αμφισβήτηση χάθηκε. Το κόστος το αναλαμβάνει το Parkfairy.`,
        action: 'Δείτε τις κρατήσεις',
        note: 'Το μερίδιό σας για αυτή την κράτηση θα σταλεί όπως πάντα, χωρίς καμία αλλαγή.',
      },
      'dispute-owners-bear': {
        subject: (reference) => `Το μερίδιό σας από την κράτηση ${reference} δεν θα σταλεί`,
        heading: 'Το μερίδιό σας από αυτή την κράτηση δεν θα σταλεί',
        body: (listing) =>
          `Η τράπεζα του οδηγού αμφισβήτησε την πληρωμή μιας κράτησης για τον χώρο «${listing}» και η αμφισβήτηση χάθηκε. Το κόστος το φέρνουν οι ιδιοκτήτες του χώρου: το μερίδιό σας για αυτή την κράτηση δεν θα σταλεί.`,
        action: 'Δείτε τα έσοδά σας',
        note: 'Οι υπόλοιπες κρατήσεις σας δεν επηρεάζονται. Αν έχετε απορίες, επικοινωνήστε με την υποστήριξη του Parkfairy.',
      },
    },
  },
  en: {
    labels: {
      listing: 'Parking',
      address: 'Address',
      space: 'Space',
      when: 'Arrival and departure',
      reference: 'Booking reference',
      total: 'Total',
      refund: 'Refund',
      answerBy: 'Answer by (Greek time)',
      reason: 'Reason',
    },
    reasons: {
      space_unavailable: 'The space isn’t available then',
      vehicle_wont_fit: 'The vehicle won’t fit the space',
      other: 'Another reason',
      no_answer: 'No answer in time',
      listing_unavailable: 'The parking no longer takes bookings',
    },
    unnamed: 'Unnamed parking',
    ownerFooter: OWNER_EMAIL_COPY.en.footer,
    driverFooter: 'Parkfairy. You’re receiving this because you booked parking with us.',
    kinds: {
      'booking-confirmed': {
        subject: (reference) => `Your parking is booked (${reference})`,
        heading: 'Your parking is booked',
        body: (listing) => `Your space at “${listing}” is booked.`,
        action: 'See your booking',
        note: 'Show the booking reference if you’re asked. You can cancel from the booking’s page, under the listing’s cancellation terms.',
      },
      'booking-cancelled': {
        subject: (reference) => `Your booking is cancelled (${reference})`,
        heading: 'Your booking is cancelled',
        body: (listing) => `You cancelled your booking at “${listing}”.`,
        action: 'See your booking',
        note: 'The space is no longer held for you. Any refund goes back to the card you paid with and can take a few days to show on your card or bank statement.',
      },
      'booking-cancelled-by-owner': {
        subject: (reference) => `Your booking is cancelled (${reference})`,
        heading: 'The owner cancelled your booking',
        body: (listing) =>
          `The owner of “${listing}” had to cancel your booking. You’ll get the full amount back.`,
        action: 'See your booking',
        note: 'We’re sorry for the trouble. The money goes back to the card you paid with and can take a few days to show on your card or bank statement. You can look for another space on Parkfairy.',
      },
      'booking-payment-refunded': {
        subject: (reference) => `Your payment is being refunded (${reference})`,
        heading: 'Your payment is being refunded',
        body: (listing) =>
          `We couldn’t book your space at “${listing}” with this payment, so all of it is going back to you.`,
        action: 'See your booking',
        note: 'It can take a few days to show on your card or bank statement.',
      },
      'booking-starting-soon': {
        subject: (reference) => `Your parking starts soon (${reference})`,
        heading: 'Your parking starts soon',
        body: (listing) => `Your stay at “${listing}” starts shortly.`,
        action: 'Open your booking pass',
        note: 'The pass has the reference and how to get in, and you can keep it available without a connection.',
      },
      'booking-ending-soon': {
        subject: (reference) => `Your parking ends soon (${reference})`,
        heading: 'Your parking ends soon',
        body: (listing) => `Your stay at “${listing}” ends shortly.`,
        action: 'See your booking',
        note: 'Staying past your departure time can block the next driver, and you may be charged for it.',
      },
      'booking-space-moved': {
        subject: (reference) => `You’ve been moved to another space (${reference})`,
        heading: 'You’ve been moved to another space',
        body: (listing) =>
          `Your space at “${listing}” was occupied. We’ve put you in another free space in the same parking, at the same price.`,
        action: 'See your booking',
        note: 'The new space is shown below and on the booking’s page. The owner has been told.',
      },
      'booking-space-refunded': {
        subject: (reference) => `You’re getting a full refund (${reference})`,
        heading: 'You’re getting a full refund',
        body: (listing) =>
          `Your space at “${listing}” was occupied and no other space was free, so the booking is cancelled and all of it is going back to you.`,
        action: 'See your booking',
        note: 'The money goes back to the card you paid with and can take a few days to show on your card or bank statement. The owner has been told.',
      },
      'booking-space-occupied-reported': {
        subject: (_reference, listing) => `A space was occupied at “${listing}”`,
        heading: 'A driver found their space occupied',
        body: (listing) =>
          `A driver with a booking at “${listing}” found a car in their space. The space shown below is the one that was occupied.`,
        action: 'See past bookings',
        note: 'The driver was moved to another space or, if none was free, refunded in full. If the booking before theirs on that space overran, you can report it from the past bookings page.',
      },
      'calendar-import-conflict': {
        subject: (_reference, listing) => `Another calendar clashes with a booking at “${listing}”`,
        heading: 'A calendar from another site clashes with a booking',
        body: (listing) =>
          `A calendar brought in for a space at “${listing}” now has an event during the booking shown below. The booking stands: Parkfairy never cancels a booking because of another calendar.`,
        action: 'See the bookings',
        note: 'If the space was booked on the other site too, cancel one of the two bookings yourself. If you cancel here, the driver gets all of their money back.',
      },
      'booking-request-sent': {
        subject: (reference) => `Your booking request was sent (${reference})`,
        heading: 'Your request was sent',
        body: (listing) =>
          `You’ve asked for a space at “${listing}”. The owner will answer by the time shown below.`,
        action: 'See your request',
        note: 'The amount is held on your card and taken only if the owner accepts. If they decline or don’t answer in time, the hold is released and you pay nothing. We’ll email you either way.',
      },
      'booking-request-declined': {
        subject: (reference) => `Your booking request was declined (${reference})`,
        heading: 'Your request was declined',
        body: (listing) => `The owner of “${listing}” couldn’t accept your request.`,
        action: 'See your request',
        note: 'You haven’t been charged. The hold on your card is released, though it can take a few days to disappear from your card or bank statement. You can search for another space on Parkfairy.',
      },
      'booking-request-unavailable': {
        subject: (reference) => `Your booking request wasn’t accepted (${reference})`,
        heading: 'Your request wasn’t accepted',
        body: (listing) =>
          `“${listing}” no longer takes bookings, so your request couldn’t be accepted.`,
        action: 'See your request',
        note: 'You haven’t been charged. The hold on your card is released, though it can take a few days to disappear from your card or bank statement. You can search for another space on Parkfairy.',
      },
      'booking-request-expired': {
        subject: (reference) => `Your booking request expired (${reference})`,
        heading: 'Your request expired',
        body: (listing) => `The owner of “${listing}” didn’t answer your request in time.`,
        action: 'See your request',
        note: 'You haven’t been charged. The hold on your card is released, though it can take a few days to disappear from your card or bank statement. You can search for another space on Parkfairy.',
      },
      'booking-requested': {
        subject: (_reference, listing) => `Booking request for “${listing}”`,
        heading: 'A driver asks to book',
        body: (listing) =>
          `A driver has asked for a space at “${listing}”. Answer by the time shown below, or the request expires.`,
        action: 'Answer the request',
        note: 'The driver’s name and number plate are on the bookings page. If you accept, the driver is charged and the booking is confirmed; if not, nothing is charged.',
      },
      'booking-received': {
        subject: (_reference, listing) => `New booking for “${listing}”`,
        heading: 'You have a new booking',
        body: (listing) => `A driver has booked a space at “${listing}”.`,
        action: 'See the bookings',
        note: 'The driver’s name and number plate are on the bookings page.',
      },
      'booking-cancelled-by-driver': {
        subject: (_reference, listing) => `A booking for “${listing}” was cancelled`,
        heading: 'A driver cancelled their booking',
        body: (listing) =>
          `The driver cancelled their booking at “${listing}”. The space is free again for those hours.`,
        action: 'See the bookings',
        note: 'You don’t need to do anything.',
      },
      'booking-cancelled-by-manager': {
        subject: (_reference, listing) => `A manager cancelled a booking for “${listing}”`,
        heading: 'A manager cancelled a booking',
        body: (listing) =>
          `A manager of “${listing}” cancelled a booking. The driver has been told and is being refunded in full.`,
        action: 'See the managers',
        note: 'The owners’ page shows who manages the listing. If you weren’t expecting this, you can remove the manager from there.',
      },
      'booking-cancelled-by-co-owner': {
        subject: (_reference, listing) => `A co-owner cancelled a booking for “${listing}”`,
        heading: 'A co-owner cancelled a booking',
        body: (listing) =>
          `A co-owner of “${listing}” cancelled a booking. The driver has been told and is being refunded in full.`,
        action: 'See the owners',
        note: 'The owners’ page shows who has access to the listing.',
      },
      'booking-cancelled-by-staff': {
        subject: (_reference, listing) => `Support cancelled a booking for “${listing}”`,
        heading: 'Support cancelled a booking',
        body: (listing) =>
          `Parkfairy support cancelled a booking for “${listing}”. The driver has been told and is being refunded in full.`,
        action: 'See the bookings',
        note: 'You won’t receive a share of this booking. If you have questions, contact Parkfairy support.',
      },
      'dispute-parkfairy-bears': {
        subject: (reference) => `Your share of booking ${reference} will be sent as usual`,
        heading: 'Your share will be sent as usual',
        body: (listing) =>
          `The driver’s bank disputed the payment for a booking at “${listing}”, and the dispute was lost. Parkfairy bears the cost.`,
        action: 'See the bookings',
        note: 'Your share of this booking will be sent as always, with no change.',
      },
      'dispute-owners-bear': {
        subject: (reference) => `Your share of booking ${reference} will not be sent`,
        heading: 'Your share of this booking will not be sent',
        body: (listing) =>
          `The driver’s bank disputed the payment for a booking at “${listing}”, and the dispute was lost. The owners of the listing bear the cost: your share of this booking will not be sent.`,
        action: 'See your earnings',
        note: 'Your other bookings are not affected. If you have questions, contact Parkfairy support.',
      },
    },
  },
};

/** The site's own formats: 24-hour clock in Greek, Intl's default in English (formats.ts). */
function stayRange(locale: OwnerEmailLocale, { start, end, timeZone }: BookingEmailFacts) {
  return new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone,
    ...(locale === 'el'
      ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
      : { hour: 'numeric', minute: '2-digit' }),
  }).formatRange(new Date(start), new Date(end));
}

/** One moment, in the site's own formats, on the listing's clock. */
function momentIn(locale: OwnerEmailLocale, at: string, timeZone: string) {
  return new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone,
    ...(locale === 'el'
      ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
      : { hour: 'numeric', minute: '2-digit' }),
  }).format(new Date(at));
}

const isReason = (
  reason: string | undefined,
  copy: DeclineReasonCopy,
): reason is keyof DeclineReasonCopy => reason !== undefined && Object.hasOwn(copy, reason);

const moneyIn = (locale: OwnerEmailLocale, amountMinor: number, currency: string) =>
  new Intl.NumberFormat(locale, { style: 'currency', currency }).format(amountMinor / 100);

export interface BookingEmail {
  kind: BookingEmailKind;
  to: string;
  locale: OwnerEmailLocale;
  /** The web app's origin. */
  webUrl: string;
  listingName?: string | undefined;
  booking: BookingEmailFacts;
}

const DRIVER_KINDS = new Set<BookingEmailKind>([
  'booking-confirmed',
  'booking-cancelled',
  'booking-payment-refunded',
  'booking-starting-soon',
  'booking-ending-soon',
  'booking-space-occupied',
  'booking-request-sent',
  'booking-request-declined',
  'booking-request-expired',
]);

export function renderBookingEmail({
  kind,
  to,
  locale,
  webUrl,
  listingName,
  booking,
}: BookingEmail): OutgoingEmail {
  const catalog = BOOKING_EMAIL_COPY[locale];
  const variant: Variant =
    kind === 'booking-cancelled-by-team'
      ? booking.cancelledByRole === 'manager'
        ? 'booking-cancelled-by-manager'
        : 'booking-cancelled-by-co-owner'
      : kind === 'booking-cancelled' && booking.cancelledBy === 'owner'
        ? 'booking-cancelled-by-owner'
        : kind === 'booking-space-occupied'
          ? booking.occupiedOutcome === 'refunded'
            ? 'booking-space-refunded'
            : 'booking-space-moved'
          : kind === 'booking-request-declined' && booking.declineReason === 'listing_unavailable'
            ? 'booking-request-unavailable'
            : kind;
  const copy = catalog.kinds[variant];
  const listing = listingName || catalog.unnamed;
  const forDriver = DRIVER_KINDS.has(kind);
  const { labels } = catalog;
  const details = [
    // The owner's words, read in the language they wrote them in.
    {
      label: labels.listing,
      value: listing,
      lang: listingName ? booking.contentLocale : undefined,
    },
    ...(booking.address
      ? [{ label: labels.address, value: booking.address, lang: booking.contentLocale }]
      : []),
    {
      label: labels.space,
      // The owners are told which space was taken; the driver, where they are now.
      value:
        kind === 'booking-space-occupied-reported'
          ? (booking.occupiedSpaceLabel ?? booking.spaceLabel)
          : booking.spaceLabel,
      lang: booking.contentLocale,
    },
    { label: labels.when, value: stayRange(locale, booking) },
    { label: labels.reference, value: booking.reference },
    { label: labels.total, value: moneyIn(locale, booking.totalMinor, booking.currency) },
    // A request still to answer says by when (5A.8); a declined one, why.
    ...((kind === 'booking-request-sent' || kind === 'booking-requested') && booking.answerBy
      ? [{ label: labels.answerBy, value: momentIn(locale, booking.answerBy, booking.timeZone) }]
      : []),
    ...(kind === 'booking-request-declined' && isReason(booking.declineReason, catalog.reasons)
      ? [{ label: labels.reason, value: catalog.reasons[booking.declineReason] }]
      : []),
    ...(forDriver && booking.refundMinor !== undefined
      ? [{ label: labels.refund, value: moneyIn(locale, booking.refundMinor, booking.currency) }]
      : []),
  ];
  // About the team, not the booking: to where the team is listed (the primary's own page).
  const path = forDriver
    ? // The reminder before a stay opens its pass; every other driver email, the booking.
      `/${locale}/bookings/${booking.id}${kind === 'booking-starting-soon' ? '/pass' : ''}`
    : kind === 'booking-cancelled-by-team'
      ? `/${locale}/owner/listings/${booking.listingId}/owners`
      : kind === 'dispute-owners-bear'
        ? `/${locale}/owner/earnings`
        : kind === 'booking-space-occupied-reported'
          ? // The stays that are over, where an overrun is reported (5.2c4).
            `/${locale}/owner/bookings?status=past&listing=${booking.listingId}`
          : `/${locale}/owner/listings/${booking.listingId}/bookings`;
  return renderEmail({
    to,
    locale,
    subject: copy.subject(booking.reference, listing),
    heading: copy.heading,
    // The name read in the language its owner wrote it in; "Unnamed parking" is the email's own.
    body: sentenceWith(copy.body, listing, listingName ? booking.contentLocale : undefined),
    details,
    action: copy.action,
    url: new URL(path, webUrl).toString(),
    note: copy.note,
    linkFallback: OWNER_EMAIL_COPY[locale].linkFallback,
    footer: forDriver ? catalog.driverFooter : catalog.ownerFooter,
  });
}
