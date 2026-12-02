import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
  serverTimestamp,
  startAfter,
  writeBatch,
  Timestamp,
  increment,
  arrayUnion,
  arrayRemove,
} from "firebase/firestore";
import { db, auth } from "../config/firebase";

// Cache for frequent queries
const queryCache = new Map();
const CACHE_TTL = 5 * 60 * 1000; // 5 minutes

// User Service
export const userService = {
  async getUser(email) {
    const cacheKey = `user_${email}`;
    const cached = queryCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
      return cached.data;
    }

    const userDoc = await getDoc(doc(db, "users", email));
    const data = userDoc.exists()
      ? { id: userDoc.id, ...userDoc.data() }
      : null;
    queryCache.set(cacheKey, { data, timestamp: Date.now() });
    return data;
  },

  async updateUser(email, data) {
    const userRef = doc(db, "users", email);
    await updateDoc(userRef, { ...data, updatedAt: Timestamp.now() });
    queryCache.delete(`user_${email}`);
    return true;
  },


  async updateUserLocality (userId, locality) {
    const usercollref = doc(db, 'users', userId)
    updateDoc(usercollref, {
      'locality' : locality
    }).then(response => {
      /*setNotification({
        isVisible: true,
        type: 'success',
        message: "user data updated!",
      });*/
    }).catch(error => {
      /*setNotification({
        isVisible: true,
        type: 'error',
        message: "An Unkown Error Occurred" + error.message,
      });*/
    })
  },
  
  async recordWebsiteVisit(userId, websiteUrl, device) {
    if (!userId || !websiteUrl) return;
  
    // Clean the URL string so it doesn't contain '.' characters in the key name 
    // (Firestore uses dots for nested paths, so we replace them or encode them)
    const safeWebKey = websiteUrl.replace(/\./g, '_'); 
  
    const userDocRef = doc(db, 'users', userId);
  
    try {
      await updateDoc(userDocRef, {
        // Overwrites or creates 'visitedWebsites.example_com' with the current time
        [`visitedWebsites.${safeWebKey}`]: {
          originalUrl: websiteUrl,
          device,
          lastVisitedAt: serverTimestamp() // Uses Firebase's server time
        }
      });
    } catch (error) {
      //console.error("Error recording website visit:", error);
    }
  },

  async createUser(email, username, isPremium = false) {
    const userRef = doc(db, "users", email);
    await setDoc(userRef, {
      email,
      username,
      isPremium,
      subscription: null,
      subDate: null,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
      transactions: [],
    });
    return true;
  },

  async getAllUsers(
    page = 1,
    pageSize = 20,
    filters = {},
    lastDoc = null,
    searchTerm = "",
  ) {
    try {
      // Base query - ordering by createdAt descending (newest first)
      // This works fine alone but requires composite index when combined with where clause
      //let q = query(collection(db, 'users'), orderBy('createdAt', 'desc'));

      // Alternative: Use document ID which is always indexed (no composite index needed)
      let q = query(collection(db, "users")); //orderBy('__name__'));

      // Apply isPremium filter if specified
      // ⚠️ This creates a composite index requirement: isPremium + createdAt
      // Without the composite index, this query will fail silently or return no results
      if (filters.isPremium !== undefined) {
        q = query(q, where("isPremium", "==", filters.isPremium));
      }

      // Add search functionality (searches email and username)
      // Add search functionality (searches email OR username)
      if (searchTerm && searchTerm.trim()) {
        const searchLower = searchTerm.toLowerCase().trim();

        // Option A: Search username only (current behavior)
        // q = query(q,
        //   where('username', '>=', searchLower),
        //   where('username', '<=', searchLower + '\uf8ff')
        // );

        // Option B: Search email only (uncomment to use)

        q = query(
          q,
          where("email", ">=", searchLower),
          where("email", "<=", searchLower + "\uf8ff"),
        );

        // Option C: For exact email match (uncomment to use)
        /*
  q = query(q, 
    where('email', '==', searchLower)
  );
  */

        // Option D: Search both email AND username using parallel queries
        // Store the original query
        /*const baseQuery = q;
  
  // Create email query
  const emailQuery = query(baseQuery,
    where('email', '>=', searchLower),
    where('email', '<=', searchLower + '\uf8ff')
  );
  
  // Create username query
  const usernameQuery = query(baseQuery,
    where('username', '>=', searchLower),
    where('username', '<=', searchLower + '\uf8ff')
  );
  
  // Run both queries and combine results
  const [emailSnapshot, usernameSnapshot] = await Promise.all([
    getDocs(emailQuery),
    getDocs(usernameQuery)
  ]);
    // Combine and deduplicate results
    const usersMap = new Map();
    emailSnapshot.forEach(doc => usersMap.set(doc.id, { id: doc.id, ...doc.data() }));
    usernameSnapshot.forEach(doc => {
      if (!usersMap.has(doc.id)) {
        usersMap.set(doc.id, { id: doc.id, ...doc.data() });
      }
    });
    
    // Convert to array and apply pagination
    const combinedUsers = Array.from(usersMap.values());
    const startIndex = (page - 1) * pageSize;
    const paginatedUsers = combinedUsers.slice(startIndex, startIndex + pageSize);
    
    return { 
      users: paginatedUsers, 
      hasMore: startIndex + pageSize < combinedUsers.length,
      lastDoc: null
    };
  */
      }

      if (!searchTerm) {
        // Add pagination using startAfter for "Load More" functionality
        // startAfter tells Firestore to start from the last document we already have
        if (lastDoc) {
          q = query(q, startAfter(lastDoc), limit(pageSize));
        } else {
          q = query(q, limit(pageSize));
        }
      }

      const snapshot = await getDocs(q);
      const users = [];
      let lastVisible = null;

      snapshot.forEach((doc) => {
        users.push({ id: doc.id, ...doc.data() });
        lastVisible = doc; // Store last document for next page
      });

      // Client-side sorting alternative (uncomment if you remove orderBy from query)
      // This sorts after fetching but is less efficient than database sorting
      /*users.sort((a, b) => {
        const dateA = a.createdAt?.toDate?.() || new Date(0);
        const dateB = b.createdAt?.toDate?.() || new Date(0);
        return dateB - dateA; // descending
      });*/

      return {
        users,
        hasMore: users.length === pageSize, // If we got full page, there might be more
        lastDoc: lastVisible, // Return last document for next pagination request
      };
    } catch (error) {
      //console.error("Error fetching users:", error);
      return { users: [], hasMore: false, lastDoc: null };
    }
  },

  async getAllUserss(page = 1, pageSize = 20, filters = {}) {
    let q = query(collection(db, "users"), orderBy("createdAt", "desc"));

    if (filters.isPremium !== undefined) {
      q = query(q, where("isPremium", "==", filters.isPremium));
    }

    const snapshot = await getDocs(query(q, limit(pageSize)));
    const users = [];
    snapshot.forEach((doc) => users.push({ id: doc.id, ...doc.data() }));

    return { users, hasMore: users.length === pageSize };
  },

  async getAllUsersss(page = 1, pageSize = 20, filters = {}) {
    let q = query(collection(db, "users"), orderBy("createdAt", "desc"));

    if (filters.isPremium !== undefined) {
      q = query(q, where("isPremium", "==", filters.isPremium));
    }

    const startAt = (page - 1) * pageSize;
    const limitedQuery = query(q, limit(pageSize));

    const snapshot = await getDocs(limitedQuery);
    const users = [];
    snapshot.forEach((doc) => users.push({ id: doc.id, ...doc.data() }));

    return { users, hasMore: users.length === pageSize };
  },
};

// Tips Service
export const tipsService = {
  async getTipsByDate(date, limit_count = 25, isPremium = false) {
    let q = query(
      collection(db, "tips"),
      where("date", "==", date),
      where("premium", "==", isPremium),
      limit(limit_count),
    );

    const snapshot = await getDocs(q);
    const tips = [];
    snapshot.forEach((doc) => tips.push({ id: doc.id, ...doc.data() }));
    return tips;
  },

  async getAllTips(page = 1, pageSize = 20) {
    let q = query(collection(db, "tips"), orderBy("date", "desc"));
    const startAt = (page - 1) * pageSize;
    const paginatedQuery = query(q, limit(pageSize));

    const snapshot = await getDocs(paginatedQuery);
    const tips = [];
    snapshot.forEach((doc) => tips.push({ id: doc.id, ...doc.data() }));

    return { tips, hasMore: tips.length === pageSize };
  },

  /*async getAllTips(page = 1, pageSize = 20) {
    const q = query(collection(db, "tips"), orderBy("date", "desc"), limit(pageSize));
    const snapshot = await getDocs(q);
    const tips = [];
    snapshot.forEach(doc => tips.push({ id: doc.id, ...doc.data() }));
    return { tips, hasMore: tips.length === pageSize };
  },*/

  /*async getAllTips(limit_count = 100) {
    const q = query(collection(db, "tips"), orderBy("date", "desc"), limit(limit_count));
    const snapshot = await getDocs(q);
    const tips = [];
    snapshot.forEach(doc => tips.push({ id: doc.id, ...doc.data() }));
    return tips;
  }*/

  async getWonTips(page = 1, pageSize = 20) {
    const q = query(
      collection(db, "tips"),
      where("won", "==", "won"),
      orderBy("date", "desc"),
      limit(pageSize),
    );

    const snapshot = await getDocs(q);
    const tips = [];
    snapshot.forEach((doc) => tips.push({ id: doc.id, ...doc.data() }));

    return { tips, hasMore: tips.length === pageSize };
  },

  async addTip(tipData) {
    const timestamp = Date.now();
    const customId =
      `${tipData.home}_${tipData.away}_${tipData.date}_${timestamp}`
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "_");
    const tipRef = doc(db, "tips", customId);
    await setDoc(tipRef, { ...tipData, createdAt: Timestamp.now() });
    return customId;
  },

  async updateTip(id, data) {
    const tipRef = doc(db, "tips", id);
    await updateDoc(tipRef, { ...data, updatedAt: Timestamp.now() });
    return true;
  },
};

// Transaction Service
export const transactionService = {
  async addTransaction(userEmail, transaction) {
    const userRef = doc(db, "users", userEmail.trim());
    const newTransaction = {
      id: `${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      ...transaction,
      createdAt: Timestamp.now(),
    };
    await updateDoc(userRef, {
      transactions: arrayUnion(newTransaction),
    });
    return newTransaction;
  },

  async getUserTransactions(userEmail, page = 1, pageSize = 10) {
    const user = await userService.getUser(userEmail);
    if (!user || !user.transactions)
      return { transactions: [], hasMore: false };

    const transactions = [...(user.transactions || [])].reverse();
    const start = (page - 1) * pageSize;
    const paginated = transactions.slice(start, start + pageSize);

    return {
      transactions: paginated,
      hasMore: start + pageSize < transactions.length,
    };
  },
};

// Contact Service
export const contactService = {
  async addContact(data) {
    const contactRef = doc(collection(db, "contacts"));
    await setDoc(contactRef, {
      ...data,
      responded: false,
      createdAt: Timestamp.now(),
    });
    return contactRef.id;
  },
};

// Clear cache on logout
export const clearCache = () => {
  queryCache.clear();
};
