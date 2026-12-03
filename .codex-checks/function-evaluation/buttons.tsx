import React from 'react';
import {createRoot} from 'react-dom/client';
import {Button} from '../../client/src/components/ui/button';
createRoot(document.getElementById('root')!).render(<main className="dark p-6" style={{background:'#17191c',color:'#fff'}}><Button>Create and enter</Button><Button variant="outline">Cancel</Button><Button variant="secondary">Inspect</Button></main>);
