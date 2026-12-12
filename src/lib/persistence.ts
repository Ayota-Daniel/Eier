import AsyncStorage from '@react-native-async-storage/async-storage';
import { createPersistence } from './persistenceCore';

export const withStorage = createPersistence(AsyncStorage);
