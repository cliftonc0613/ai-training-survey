import { useState, useEffect, useCallback, useRef } from 'react';
import type { OfflineQueueItem } from '../types';
import { indexedDB, STORE_NAMES } from '../utils/storage';
import { db } from '../supabaseClient';

interface UseOfflineQueueReturn {
  queue: OfflineQueueItem[];
  isOnline: boolean;
  isSyncing: boolean;
  addToQueue: (item: Omit<OfflineQueueItem, 'id' | 'timestamp' | 'retryCount' | 'synced'>) => Promise<void>;
  processQueue: () => Promise<void>;
  clearQueue: () => Promise<void>;
  getQueueSize: () => number;
  getPendingCount: () => number;
}

const MAX_RETRY_COUNT = 5;

export function useOfflineQueue(): UseOfflineQueueReturn {
  const [queue, setQueue] = useState<OfflineQueueItem[]>([]);
  const [isOnline, setIsOnline] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);

  // Use refs to avoid stale closures in callbacks
  const queueRef = useRef<OfflineQueueItem[]>([]);
  const isSyncingRef = useRef(false);
  const isOnlineRef = useRef(true);

  // Keep refs in sync with state
  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);

  useEffect(() => {
    isSyncingRef.current = isSyncing;
  }, [isSyncing]);

  useEffect(() => {
    isOnlineRef.current = isOnline;
  }, [isOnline]);

  // Load queue from IndexedDB
  const loadQueue = useCallback(async () => {
    try {
      const items = await indexedDB.getAll<OfflineQueueItem>(STORE_NAMES.OFFLINE_QUEUE);
      setQueue(items);
    } catch (error) {
      console.error('Error loading offline queue:', error);
    }
  }, []);

  // Process a single queue item
  const processItem = useCallback(async (item: OfflineQueueItem): Promise<boolean> => {
    try {
      if (item.type === 'user') {
        // User data from offline queue uses camelCase
        const userData = item.data as {
          id?: string;
          name: string;
          email: string;
          phone: string;
          resumeToken: string;
          createdAt: string;
          updatedAt: string;
        };
        await db.createUser({
          id: userData.id,
          name: userData.name,
          email: userData.email,
          phone: userData.phone,
          resume_token: userData.resumeToken,
          created_at: userData.createdAt,
          updated_at: userData.updatedAt,
        });
      } else if (item.type === 'response') {
        // Response data - cast to unknown first for type safety
        const responseData = item.data as unknown as Parameters<typeof db.createQuizResponse>[0];
        await db.createQuizResponse(responseData);
      }
      return true;
    } catch (error) {
      console.error(`Failed to sync item ${item.id}:`, error);
      return false;
    }
  }, []);

  // Process the queue
  const processQueue = useCallback(async () => {
    // Guard against concurrent processing
    if (!isOnlineRef.current || isSyncingRef.current) {
      return;
    }

    const currentQueue = queueRef.current;
    const pendingItems = currentQueue.filter((item) => !item.synced && item.retryCount < MAX_RETRY_COUNT);

    if (pendingItems.length === 0) {
      return;
    }

    setIsSyncing(true);

    try {
      for (const item of pendingItems) {
        // Check if still online before each item
        if (!isOnlineRef.current) {
          break;
        }

        const success = await processItem(item);

        if (success) {
          // Mark as synced
          const updatedItem = { ...item, synced: true };
          await indexedDB.set(STORE_NAMES.OFFLINE_QUEUE, updatedItem);
          setQueue((prev) =>
            prev.map((qItem) => (qItem.id === item.id ? updatedItem : qItem))
          );
        } else {
          // Increment retry count
          const updatedItem = { ...item, retryCount: item.retryCount + 1 };
          await indexedDB.set(STORE_NAMES.OFFLINE_QUEUE, updatedItem);
          setQueue((prev) =>
            prev.map((qItem) => (qItem.id === item.id ? updatedItem : qItem))
          );

          if (updatedItem.retryCount >= MAX_RETRY_COUNT) {
            console.warn(`Item ${item.id} exceeded max retry count`);
          }
        }
      }
    } catch (error) {
      console.error('Error processing offline queue:', error);
    } finally {
      setIsSyncing(false);
    }
  }, [processItem]);

  // Add item to queue
  const addToQueue = useCallback(
    async (item: Omit<OfflineQueueItem, 'id' | 'timestamp' | 'retryCount' | 'synced'>) => {
      const queueItem: OfflineQueueItem = {
        ...item,
        id: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        retryCount: 0,
        synced: false,
      };

      try {
        await indexedDB.set(STORE_NAMES.OFFLINE_QUEUE, queueItem);
        setQueue((prev) => [...prev, queueItem]);

        // Try to sync immediately if online
        if (isOnlineRef.current && !isSyncingRef.current) {
          // Use setTimeout to avoid blocking the current call
          setTimeout(() => processQueue(), 0);
        }
      } catch (error) {
        console.error('Error adding item to offline queue:', error);
        throw error;
      }
    },
    [processQueue]
  );

  // Clear the queue
  const clearQueue = useCallback(async () => {
    try {
      await indexedDB.clear(STORE_NAMES.OFFLINE_QUEUE);
      setQueue([]);
    } catch (error) {
      console.error('Error clearing offline queue:', error);
      throw error;
    }
  }, []);

  // Get queue size
  const getQueueSize = useCallback(() => {
    return queueRef.current.length;
  }, []);

  // Get pending count
  const getPendingCount = useCallback(() => {
    return queueRef.current.filter((item) => !item.synced && item.retryCount < MAX_RETRY_COUNT).length;
  }, []);

  // Monitor online/offline status
  useEffect(() => {
    const updateOnlineStatus = () => {
      const online = navigator.onLine;
      setIsOnline(online);

      // If coming online and have pending items, process them
      if (online && !isSyncingRef.current) {
        const hasPending = queueRef.current.some(
          (item) => !item.synced && item.retryCount < MAX_RETRY_COUNT
        );
        if (hasPending) {
          processQueue();
        }
      }
    };

    // Set initial status
    setIsOnline(navigator.onLine);

    // Add event listeners
    window.addEventListener('online', updateOnlineStatus);
    window.addEventListener('offline', updateOnlineStatus);

    return () => {
      window.removeEventListener('online', updateOnlineStatus);
      window.removeEventListener('offline', updateOnlineStatus);
    };
  }, [processQueue]);

  // Load queue on mount
  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  return {
    queue,
    isOnline,
    isSyncing,
    addToQueue,
    processQueue,
    clearQueue,
    getQueueSize,
    getPendingCount,
  };
}
