# GPU Lab opcional

Este adaptador llama al Space Gradio autenticado de GPU Lab y aplica un
presupuesto máximo de 270 segundos, menor que la cuota aproximada de cinco
minutos de ZeroGPU. No es una dependencia del API: si el Space está ocupado o
fuera de servicio, el flujo principal debe continuar localmente.

Instala sus dependencias en un entorno Python aislado:

```powershell
python -m pip install -r gpu-lab/requirements.txt
```

Configura `GPU_LAB_API_KEY` sólo en el entorno de ejecución y nunca en Git.
Ejemplo:

```powershell
$env:GPU_LAB_API_KEY = "..."
python gpu-lab/gpu_lab_client.py "Tarea breve y no sensible"
```
